/**
 * Acidente com material biológico (ADR-339), conforme o protocolo do Ministério da Saúde.
 *  - Registro (equipe): colaborador, horário (não futuro), exposição (percutânea, mucosa, pele não íntegra ou íntegra),
 *    material, descrição, paciente-fonte (opcional) e as sorologias da fonte (HIV, hepatite B e C: positivo, negativo
 *    ou desconhecido) e se a CAT foi emitida.
 *    O serviço calcula: há risco quando a exposição não é em pele íntegra e o material é sangue ou fluido com sangue;
 *    a profilaxia (PEP) é recomendada com risco e fonte HIV positiva ou desconhecida. O banco confere.
 *  - PEP uma vez: iniciada (até 72 h do acidente; depois de 2 h vem o aviso) ou recusada. Trava `so_completa`.
 *  - Acompanhamento com risco: 6 semanas, 3 meses e 6 meses, cada um uma vez, não antes da data; soroconversão exige a
 *    observação. Só inserção.
 *  - Painel: os acidentes de 12 meses e os abertos, com a próxima etapa e o atraso; PEP pendente primeiro.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const sor = z.enum(['positivo', 'negativo', 'desconhecido']);
export const MARCOS: Record<string, { nome: string; dias: number }> = { '6_semanas': { nome: '6 semanas', dias: 42 }, '3_meses': { nome: '3 meses', dias: 90 }, '6_meses': { nome: '6 meses', dias: 180 } };
export const JANELA_PEP_H = 72;
export const IDEAL_PEP_H = 2;

export const acidenteSchema = z.object({ colaborador_id: z.string().uuid(), ocorrido_em: z.string().datetime({ offset: true }),
  exposicao: z.enum(['percutanea', 'mucosa', 'pele_nao_integra', 'pele_integra']), material: z.enum(['sangue', 'fluido_com_sangue', 'outro_fluido']),
  descricao: z.string().trim().min(5).max(500), paciente_fonte_id: z.string().uuid().optional(), fonte_hiv: sor, fonte_hbv: sor, fonte_hcv: sor, cat_emitida: z.boolean() }).strict();
export const pepSchema = z.object({ iniciada: z.boolean(), em: z.string().datetime({ offset: true }).optional() }).strict();
export const seguimentoSchema = z.object({ marco: z.enum(['6_semanas', '3_meses', '6_meses']), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  soroconversao: z.boolean(), observacao: z.string().trim().min(3).max(300).optional() }).strict();

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof acidenteSchema>) {
  const { rows: [s] } = await db.query(`SELECT id, name FROM staff_members WHERE id = $1 AND active`, [b.colaborador_id]);
  if (!s) throw notFound('Colaborador');
  if (b.paciente_fonte_id) { const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_fonte_id]); if (!p) throw notFound('Paciente-fonte'); }
  const em = new Date(b.ocorrido_em);
  if (em.getTime() > Date.now() + 60000) throw new AppError(400, 'VALIDACAO', 'O horário do acidente não pode ser futuro');
  const risco = b.exposicao !== 'pele_integra' && b.material !== 'outro_fluido';
  const pep = risco && b.fonte_hiv !== 'negativo';
  const { rows: [r] } = await db.query(
    `INSERT INTO biological_exposures (tenant_id, staff_id, occurred_at, exposure, material, description, source_patient_id, source_hiv, source_hbv, source_hcv, risk, pep_recommended, cat_issued, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.tenantId, b.colaborador_id, em.toISOString(), b.exposicao, b.material, b.descricao, b.paciente_fonte_id ?? null, b.fonte_hiv, b.fonte_hbv, b.fonte_hcv, risco, pep, b.cat_emitida, ator(ctx)]);
  await audit(db, ctx, { entity: 'biological_exposure', entityId: r.id, action: risco ? 'acidente_com_risco' : 'acidente_sem_risco', diff: b });
  const avisos = [pep && `PEP recomendada: inicie em até ${IDEAL_PEP_H} h (no máximo ${JANELA_PEP_H} h)`, risco && b.fonte_hbv !== 'negativo' && 'Avalie a vacina e a imunoglobulina da hepatite B conforme o anti-HBs',
    !b.cat_emitida && 'Emita a CAT', risco && 'Notifique no SINAN (acidente de trabalho com material biológico)'].filter(Boolean);
  return { id: r.id as string, colaborador: s.name, risco, pep_recomendada: pep, avisos };
}

export async function pep(db: Db, ctx: Ctx, id: string, b: z.infer<typeof pepSchema>) {
  const { rows: [a] } = await db.query(`SELECT id, occurred_at, risk, pep_by FROM biological_exposures WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Acidente');
  if (a.pep_by) throw new AppError(409, 'PEP_REGISTRADA', 'A decisão da PEP já foi registrada');
  if (!a.risk) throw new AppError(422, 'SEM_RISCO', 'Exposição sem risco: não há indicação de PEP');
  let horas: number | null = null;
  let em: Date | null = null;
  if (b.iniciada) {
    em = b.em ? new Date(b.em) : new Date();
    if (em.getTime() > Date.now() + 60000) throw new AppError(400, 'VALIDACAO', 'O horário não pode ser futuro');
    horas = (em.getTime() - new Date(a.occurred_at).getTime()) / 3600000;
    if (horas < 0) throw new AppError(400, 'VALIDACAO', 'A PEP é depois do acidente');
    if (horas > JANELA_PEP_H) throw new AppError(422, 'FORA_DA_JANELA', `PEP depois de ${JANELA_PEP_H} h não é indicada (${Math.round(horas)} h)`);
  }
  await db.query(`UPDATE biological_exposures SET pep_started_at = $2, pep_declined = $3, pep_by = $4 WHERE id = $1`, [id, em?.toISOString() ?? null, !b.iniciada, ator(ctx)]);
  await audit(db, ctx, { entity: 'biological_exposure', entityId: id, action: b.iniciada ? 'pep_iniciada' : 'pep_recusada', diff: { horas } });
  return { id, iniciada: b.iniciada, horas: horas == null ? null : Math.round(horas * 10) / 10,
    aviso: horas != null && horas > IDEAL_PEP_H ? `Iniciada após ${IDEAL_PEP_H} h do acidente (o ideal é em até ${IDEAL_PEP_H} h)` : null };
}

export async function seguimento(db: Db, ctx: Ctx, id: string, b: z.infer<typeof seguimentoSchema>) {
  const { rows: [a] } = await db.query(`SELECT id, risk, (occurred_at AT TIME ZONE $2)::date::text AS dia FROM biological_exposures WHERE id = $1`, [id, ctx.timezone]);
  if (!a) throw notFound('Acidente');
  if (!a.risk) throw new AppError(422, 'SEM_RISCO', 'Exposição sem risco: não há acompanhamento sorológico');
  if (b.soroconversao && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', 'Soroconversão: descreva o resultado e o encaminhamento');
  const dia = b.data ?? hoje(ctx);
  const devido = new Date(Date.parse(a.dia) + MARCOS[b.marco].dias * 86400000).toISOString().slice(0, 10);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  if (dia < new Date(Date.parse(devido) - 7 * 86400000).toISOString().slice(0, 10)) throw new AppError(422, 'ANTECIPADO', `O acompanhamento de ${MARCOS[b.marco].nome} é a partir de ${devido}`);
  const { rows: [dup] } = await db.query(`SELECT id FROM exposure_followups WHERE exposure_id = $1 AND milestone = $2`, [id, b.marco]);
  if (dup) throw new AppError(409, 'ETAPA_REGISTRADA', `O acompanhamento de ${MARCOS[b.marco].nome} já foi registrado`);
  const { rows: [r] } = await db.query(
    `INSERT INTO exposure_followups (tenant_id, exposure_id, milestone, done_on, seroconversion, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, id, b.marco, dia, b.soroconversao, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'exposure_followup', entityId: r.id, action: b.soroconversao ? 'soroconversao' : 'seguimento', diff: { acidente: id, ...b } });
  return { id: r.id as string, acidente_id: id, ...b, data: dia, alerta: b.soroconversao ? 'Soroconversão: encaminhe ao infectologista e comunique o SESMT' : null };
}

export async function painel(db: Db, ctx: Ctx) {
  const h = hoje(ctx);
  const { rows } = await db.query(
    `SELECT b.*, m.name AS colaborador, m.sector, (b.occurred_at AT TIME ZONE $1)::date::text AS dia,
            coalesce((SELECT json_agg(f.milestone) FROM exposure_followups f WHERE f.exposure_id = b.id), '[]') AS feitos
       FROM biological_exposures b JOIN staff_members m ON m.id = b.staff_id
      WHERE b.occurred_at >= now() - interval '365 days' OR (b.risk AND (SELECT count(*) FROM exposure_followups f WHERE f.exposure_id = b.id) < 3)
      ORDER BY b.occurred_at DESC LIMIT 500`, [ctx.timezone]);
  const itens = rows.map((r: any) => {
    const prox = r.risk ? Object.keys(MARCOS).find((k) => !r.feitos.includes(k)) ?? null : null;
    const devido = prox ? new Date(Date.parse(r.dia) + MARCOS[prox].dias * 86400000).toISOString().slice(0, 10) : null;
    return { id: r.id, colaborador: r.colaborador, setor: r.sector, ocorrido_em: r.occurred_at, exposicao: r.exposure, material: r.material, risco: r.risk, pep_recomendada: r.pep_recommended,
      pep: r.pep_by ? (r.pep_declined ? 'recusada' : 'iniciada') : r.risk ? 'pendente' : null, pep_em: r.pep_started_at, cat_emitida: r.cat_issued,
      fonte: { hiv: r.source_hiv, hbv: r.source_hbv, hcv: r.source_hcv }, acompanhamentos: r.feitos, proximo: prox, proximo_nome: prox ? MARCOS[prox].nome : null, proximo_em: devido,
      atrasado: !!devido && devido < h, encerrado: !r.risk || !prox };
  }).sort((a, b) => Number(b.pep === 'pendente') - Number(a.pep === 'pendente'));
  return { marcos: MARCOS, resumo: { acidentes_12m: itens.length, com_risco: itens.filter((i) => i.risco).length, pep_pendente: itens.filter((i) => i.pep === 'pendente').length,
    acompanhamento_atrasado: itens.filter((i) => i.atrasado).length, sem_cat: itens.filter((i) => !i.cat_emitida).length }, itens };
}
