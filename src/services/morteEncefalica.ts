/**
 * Protocolo de morte encefálica e doação (ADR-332), conforme a Resolução CFM 2.173/2017.
 *  - Abertura (equipe): paciente, causa conhecida e os pré-requisitos (lesão encefálica de causa conhecida, sem fatores
 *    de confusão, temperatura acima de 35 °C, saturação acima de 94%, pressão adequada e 6 horas de observação);
 *    faltando algum → 422 PRE_REQUISITOS. O intervalo mínimo entre os exames clínicos vem da idade: 7 dias a 2 meses,
 *    24 h; 2 a 24 meses, 12 h; a partir de 2 anos, 1 h (sem a data de nascimento, 1 h com aviso). Menos de 7 dias → 422.
 *    Um protocolo aberto por paciente.
 *  - Etapas, cada uma uma vez (só inserção): 1º exame clínico; 2º exame, por outro médico e depois do intervalo; teste
 *    de apneia; exame complementar; conclusão (com todas as anteriores); notificação à central de transplantes e
 *    entrevista familiar (depois da conclusão); interrupção (antes da conclusão, com o motivo).
 *  - Painel: protocolos abertos com a próxima etapa e os concluídos sem a notificação obrigatória.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const PRE_REQ: Record<string, string> = { lesao_conhecida: 'Lesão encefálica de causa conhecida e irreversível', sem_confusores: 'Sem fatores de confusão (sedação, distúrbio metabólico)',
  temperatura: 'Temperatura acima de 35 °C', saturacao: 'Saturação acima de 94%', pressao: 'Pressão arterial adequada', observacao_6h: 'Observação e tratamento por 6 horas ou mais' };
export const ETAPAS: Record<string, string> = { exame_1: '1º exame clínico', exame_2: '2º exame clínico', apneia: 'Teste de apneia', complementar: 'Exame complementar',
  conclusao: 'Conclusão', notificacao_central: 'Notificação à central de transplantes', entrevista_familiar: 'Entrevista familiar', interrupcao: 'Interrupção' };
const ORDEM = ['exame_1', 'exame_2', 'apneia', 'complementar', 'conclusao', 'notificacao_central', 'entrevista_familiar'];

export const aberturaSchema = z.object({ paciente_id: z.string().uuid(), causa: z.string().trim().min(3).max(200),
  pre_requisitos: z.object(Object.fromEntries(Object.keys(PRE_REQ).map((k) => [k, z.boolean()])) as Record<string, z.ZodBoolean>).strict() }).strict();
export const etapaSchema = z.object({ etapa: z.enum(['exame_1', 'exame_2', 'apneia', 'complementar', 'conclusao', 'notificacao_central', 'entrevista_familiar', 'interrupcao']),
  examinador: z.string().trim().min(3).max(120).optional(), detalhe: z.string().trim().min(2).max(300).optional(), doacao_autorizada: z.boolean().optional(),
  em: z.string().datetime({ offset: true }).optional() }).strict();

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof aberturaSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, birth_date::text AS nasc, (${HOJE_SQL} - birth_date) AS dias FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const faltam = Object.entries(b.pre_requisitos).filter(([, v]) => !v).map(([k]) => PRE_REQ[k]);
  if (faltam.length) throw new AppError(422, 'PRE_REQUISITOS', 'Pré-requisitos não atendidos para abrir o protocolo', { faltam });
  const dias = p.dias == null ? null : Number(p.dias);
  if (dias != null && dias < 7) throw new AppError(422, 'IDADE_MINIMA', 'O protocolo não se aplica a recém-nascidos com menos de 7 dias');
  const intervalo = dias == null || dias >= 730 ? 1 : dias >= 60 ? 12 : 24;
  const { rows: [ab] } = await db.query(
    `SELECT b.id FROM brain_death_protocols b WHERE b.patient_id = $1 AND NOT EXISTS (SELECT 1 FROM brain_death_steps s WHERE s.protocol_id = b.id AND s.step IN ('conclusao','interrupcao'))`, [b.paciente_id]);
  if (ab) throw new AppError(409, 'PROTOCOLO_ABERTO', 'O paciente já tem um protocolo aberto', { id: ab.id });
  const { rows: [r] } = await db.query(`INSERT INTO brain_death_protocols (tenant_id, patient_id, cause, min_interval_hours, opened_by) VALUES ($1,$2,$3,$4,$5) RETURNING id, opened_at`,
    [ctx.tenantId, b.paciente_id, b.causa, intervalo, ator(ctx)]);
  await audit(db, ctx, { entity: 'brain_death_protocol', entityId: r.id, action: 'abertura', diff: b });
  return { id: r.id as string, paciente_id: b.paciente_id, intervalo_minimo_h: intervalo, aviso: dias == null ? 'Sem data de nascimento: intervalo de adulto (1 h)' : null };
}

export async function etapa(db: Db, ctx: Ctx, id: string, b: z.infer<typeof etapaSchema>) {
  const { rows: [pr] } = await db.query(`SELECT * FROM brain_death_protocols WHERE id = $1 FOR UPDATE`, [id]);
  if (!pr) throw notFound('Protocolo');
  const { rows: feitas } = await db.query(`SELECT step, examiner, done_at FROM brain_death_steps WHERE protocol_id = $1`, [id]);
  const f = new Map(feitas.map((x: any) => [x.step, x]));
  if (f.has(b.etapa)) throw new AppError(409, 'ETAPA_REGISTRADA', `${ETAPAS[b.etapa]} já registrada`);
  if (f.has('interrupcao')) throw new AppError(422, 'PROTOCOLO_INTERROMPIDO', 'Protocolo interrompido');
  const em = b.em ? new Date(b.em) : new Date();
  if (em.getTime() > Date.now() + 60000 || em < new Date(pr.opened_at)) throw new AppError(400, 'VALIDACAO', 'O horário deve estar entre a abertura e agora');
  const exige = (etapas: string[]) => { const falta = etapas.filter((e) => !f.has(e)); if (falta.length) throw new AppError(422, 'ETAPAS_PENDENTES', `Antes: ${falta.map((e) => ETAPAS[e]).join(', ')}`, { faltam: falta }); };
  let detalhe = b.detalhe ?? null;
  if (b.etapa === 'exame_1' || b.etapa === 'exame_2') {
    if (!b.examinador) throw new AppError(400, 'VALIDACAO', 'Informe o médico examinador');
    if (f.has('conclusao')) throw new AppError(422, 'PROTOCOLO_CONCLUIDO', 'Protocolo concluído');
  }
  if (b.etapa === 'exame_2') {
    exige(['exame_1']);
    const e1: any = f.get('exame_1');
    if (e1.examiner.trim().toLowerCase() === b.examinador!.trim().toLowerCase()) throw new AppError(422, 'EXAMINADOR_DIFERENTE', 'O 2º exame é feito por outro médico');
    if (em.getTime() - new Date(e1.done_at).getTime() < pr.min_interval_hours * 3600000)
      throw new AppError(422, 'INTERVALO_MINIMO', `O 2º exame só depois de ${pr.min_interval_hours} h do 1º`);
  }
  if (b.etapa === 'apneia') exige(['exame_1']);
  if (b.etapa === 'complementar' && !b.detalhe) throw new AppError(400, 'VALIDACAO', 'Informe o exame complementar (ex.: EEG, doppler transcraniano, arteriografia)');
  if (b.etapa === 'conclusao') exige(['exame_1', 'exame_2', 'apneia', 'complementar']);
  if (b.etapa === 'notificacao_central') exige(['conclusao']);
  if (b.etapa === 'entrevista_familiar') {
    exige(['conclusao']);
    if (b.doacao_autorizada == null) throw new AppError(400, 'VALIDACAO', 'Informe se a família autorizou a doação');
    detalhe = b.doacao_autorizada ? 'doação autorizada' : 'doação recusada';
  }
  if (b.etapa === 'interrupcao') {
    if (f.has('conclusao')) throw new AppError(422, 'PROTOCOLO_CONCLUIDO', 'Protocolo concluído');
    if (!b.detalhe) throw new AppError(400, 'VALIDACAO', 'Informe o motivo da interrupção');
  }
  const { rows: [r] } = await db.query(`INSERT INTO brain_death_steps (tenant_id, protocol_id, step, examiner, detail, done_at, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, id, b.etapa, b.examinador ?? null, detalhe, em.toISOString(), ator(ctx)]);
  await audit(db, ctx, { entity: 'brain_death_step', entityId: r.id, action: b.etapa, diff: { protocolo: id, ...b } });
  return { id: r.id as string, protocolo_id: id, etapa: b.etapa, detalhe,
    alerta: b.etapa === 'conclusao' ? 'Morte encefálica confirmada: notifique a central de transplantes (obrigatório) e comunique a família' : null };
}

export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT b.*, p.name AS paciente, coalesce((SELECT json_agg(json_build_object('etapa', s.step, 'em', s.done_at, 'examinador', s.examiner, 'detalhe', s.detail) ORDER BY s.done_at)
              FROM brain_death_steps s WHERE s.protocol_id = b.id), '[]') AS etapas
       FROM brain_death_protocols b JOIN patients p ON p.id = b.patient_id
      WHERE b.opened_at >= now() - interval '30 days' OR NOT EXISTS (SELECT 1 FROM brain_death_steps s WHERE s.protocol_id = b.id AND s.step IN ('notificacao_central','interrupcao'))
      ORDER BY b.opened_at DESC LIMIT 100`);
  const itens = rows.map((r: any) => {
    const feitas = new Set(r.etapas.map((e: any) => e.etapa));
    const situacao = feitas.has('interrupcao') ? 'interrompido' : feitas.has('conclusao') ? 'confirmado' : 'aberto';
    const proxima = situacao === 'interrompido' ? null : ORDEM.find((e) => !feitas.has(e)) ?? null;
    return { id: r.id, paciente_id: r.patient_id, paciente: r.paciente, causa: r.cause, aberto_em: r.opened_at, intervalo_minimo_h: r.min_interval_hours, etapas: r.etapas,
      situacao, proxima, proxima_nome: proxima ? ETAPAS[proxima] : null, sem_notificacao: situacao === 'confirmado' && !feitas.has('notificacao_central') };
  });
  return { pre_requisitos: PRE_REQ, etapas: ETAPAS, resumo: { abertos: itens.filter((i) => i.situacao === 'aberto').length, sem_notificacao: itens.filter((i) => i.sem_notificacao).length }, itens };
}
