/**
 * Navegação do paciente oncológico (ADR-118).
 *  - Um caso ativo por paciente, aberto na suspeita ou no diagnóstico, com o(a) navegador(a) e a localização.
 *  - Marcos em ordem: suspeita → diagnóstico → estadiamento (opcional) → plano terapêutico → início do tratamento.
 *    O início do tratamento conclui a navegação. Datas não voltam nem ficam no futuro.
 *  - Prazos: 30 dias da suspeita ao diagnóstico (Lei 13.896/2019) e 60 dias do diagnóstico ao tratamento
 *    (Lei 12.732/2012). Alerta com o prazo vencido ou a 7 dias de vencer.
 *  - Contatos (telefone, WhatsApp, presencial) com a data do próximo; barreiras (transporte, financeira, agendamento,
 *    exame, convênio, documentação, comunicação, emocional, familiar) abertas até a resolução.
 *  - Encerramento sem tratamento: sem câncer, óbito, transferência, desistência ou outro.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const k = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const dia = /^\d{4}-\d{2}-\d{2}$/;
const somaDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const entre = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

export const PRAZOS = { DIAGNOSTICO: 30, TRATAMENTO: 60, AVISO: 7 } as const;
export const MARCOS = { diagnostico: 'Diagnóstico', estadiamento: 'Estadiamento', plano: 'Plano terapêutico', tratamento: 'Início do tratamento' } as const;
type Marco = keyof typeof MARCOS;
const COLUNA: Record<Marco, string> = { diagnostico: 'diagnosis_on', estadiamento: 'staging_on', plano: 'plan_on', tratamento: 'treatment_on' };
export const BARREIRAS = { transporte: 'Transporte', financeira: 'Financeira', agendamento: 'Agendamento', exame: 'Exame ou laudo', convenio: 'Convênio ou autorização',
  documentacao: 'Documentação', comunicacao: 'Comunicação', emocional: 'Emocional', familiar: 'Familiar', outra: 'Outra' } as const;
export const CANAIS = { telefone: 'Telefone', whatsapp: 'WhatsApp', presencial: 'Presencial' } as const;
export const MOTIVOS = { sem_cancer: 'Sem câncer', obito: 'Óbito', transferencia: 'Transferência', desistencia: 'Desistência', outro: 'Outro' } as const;

export const aberturaSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  navegador_id: z.string().uuid(),
  localizacao: z.string().trim().min(3).max(120),
  suspeita_em: z.string().regex(dia).optional(),
  diagnostico_em: z.string().regex(dia).optional(),
  observacao: z.string().trim().min(3).max(1000).optional(),
}).strict();
export const marcoSchema = z.object({ marco: z.enum(k(MARCOS)), data: z.string().regex(dia), nota: z.string().trim().min(3).max(1000).optional() }).strict();
export const contatoSchema = z.object({ canal: z.enum(k(CANAIS)), resumo: z.string().trim().min(3).max(1000), proximo_em: z.string().regex(dia).optional() }).strict();
export const barreiraSchema = z.object({ tipo: z.enum(k(BARREIRAS)), descricao: z.string().trim().min(3).max(1000) }).strict();
export const resolucaoSchema = z.object({ resolucao: z.string().trim().min(3).max(1000) }).strict();
export const encerrarSchema = z.object({ motivo: z.enum(k(MOTIVOS)), nota: z.string().trim().min(3).max(500).optional() }).strict();
export const listaSchema = z.object({ situacao: z.enum(['ativos', 'todos']).default('ativos') });
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

// ---------------------------------------------------------------- consultar

const C_SQL = `SELECT c.*, p.name AS paciente, p.medical_record, n.name AS navegador FROM navigation_cases c
  JOIN patients p ON p.id = c.patient_id JOIN professionals n ON n.id = c.navigator_id`;

/** A etapa atual, o prazo legal que corre e os alertas. */
function situacao(c: any, eventos: any[], hoje: string) {
  const etapa = c.treatment_on ? 'tratamento' : c.plan_on ? 'plano' : c.staging_on ? 'estadiamento' : c.diagnosis_on ? 'diagnostico' : 'suspeita';
  const prazo = !c.diagnosis_on ? { marco: 'diagnostico' as const, ate: somaDias(c.suspicion_on, PRAZOS.DIAGNOSTICO), lei: 'Lei 13.896/2019 (30 dias)' }
    : !c.treatment_on ? { marco: 'tratamento' as const, ate: somaDias(c.diagnosis_on, PRAZOS.TRATAMENTO), lei: 'Lei 12.732/2012 (60 dias)' } : null;
  const abertas = eventos.filter((e) => e.kind === 'barreira' && !eventos.some((r) => r.kind === 'resolucao' && r.barrier_id === e.id));
  const contatos = eventos.filter((e) => e.kind === 'contato');
  const proximo = contatos.length ? (contatos[contatos.length - 1].next_contact_on as string | null) : null;
  const alertas: string[] = [];
  if (c.status === 'ativo') {
    if (prazo) {
      const resta = entre(hoje, prazo.ate);
      if (resta < 0) alertas.push(`${MARCOS[prazo.marco]} fora do prazo (${prazo.lei}): venceu há ${-resta} dia(s)`);
      else if (resta <= PRAZOS.AVISO) alertas.push(`${MARCOS[prazo.marco]}: prazo vence em ${resta} dia(s)`);
    }
    if (abertas.length) alertas.push(`${abertas.length} barreira(s) aberta(s): ${abertas.map((b) => BARREIRAS[b.barrier as keyof typeof BARREIRAS]).join(', ')}`);
    if (proximo && proximo < hoje) alertas.push('Contato atrasado');
  }
  return { etapa, prazo: prazo ? { ...prazo, dias_restantes: entre(hoje, prazo.ate) } : null, barreiras_abertas: abertas, proximo_contato: proximo, alertas };
}

function evView(e: any) {
  return { id: e.id as string, tipo: e.kind as string, canal: e.channel as string | null, barreira: e.barrier as string | null, resolve: e.barrier_id as string | null,
    marco: e.milestone as string | null, marco_em: e.milestone_on as string | null, resumo: e.summary as string, proximo_em: e.next_contact_on as string | null,
    em: e.recorded_at as Date, por: e.recorded_by as string };
}

function view(c: any, eventos: any[], hoje: string) {
  const ev = eventos.filter((e) => e.case_id === c.id);
  const s = situacao(c, ev, hoje);
  return {
    id: c.id as string, codigo: c.code as string, situacao: c.status as 'ativo' | 'concluido' | 'encerrado', localizacao: c.site as string,
    paciente: { id: c.patient_id as string, nome: c.paciente as string, prontuario: c.medical_record as string },
    navegador: { id: c.navigator_id as string, nome: c.navegador as string },
    marcos: { suspeita: c.suspicion_on as string | null, diagnostico: c.diagnosis_on as string | null, estadiamento: c.staging_on as string | null,
      plano: c.plan_on as string | null, tratamento: c.treatment_on as string | null },
    dias_diagnostico: c.suspicion_on && c.diagnosis_on ? entre(c.suspicion_on, c.diagnosis_on) : null,
    dias_tratamento: c.diagnosis_on && c.treatment_on ? entre(c.diagnosis_on, c.treatment_on) : null,
    etapa: s.etapa, prazo: s.prazo, alertas: s.alertas, proximo_contato: s.proximo_contato,
    barreiras_abertas: s.barreiras_abertas.map((b) => ({ id: b.id as string, tipo: b.barrier as string, nome: BARREIRAS[b.barrier as keyof typeof BARREIRAS], descricao: b.summary as string })),
    encerramento: c.close_reason ? { motivo: c.close_reason as string, nota: c.close_note as string | null, em: c.closed_on as string } : null,
    observacao: c.notes as string | null, aberto: { em: c.opened_at as Date, por: c.opened_by as string },
    eventos: ev.map(evView),
  };
}

async function eventosDe(db: Db, ids: string[]) {
  if (!ids.length) return [] as any[];
  const { rows } = await db.query(`SELECT * FROM navigation_events WHERE case_id = ANY($1::uuid[]) ORDER BY recorded_at`, [ids]);
  return rows;
}

/** Fila: casos ativos (alertas e prazo mais curto primeiro) e indicadores de 12 meses. */
export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = hojeDe(ctx);
  const { rows } = await db.query(`${C_SQL} WHERE ($1 = 'todos' OR c.status = 'ativo') ORDER BY c.opened_at DESC LIMIT 300`, [q.situacao]);
  const evs = await eventosDe(db, rows.map((c: any) => c.id));
  const casos = rows.map((c: any) => view(c, evs, hoje));
  casos.sort((a, b) => Number(b.situacao === 'ativo') - Number(a.situacao === 'ativo') || b.alertas.length - a.alertas.length
    || (a.prazo?.dias_restantes ?? 9999) - (b.prazo?.dias_restantes ?? 9999));
  const { rows: [i] } = await db.query(
    `SELECT count(*)::int AS casos,
            count(*) FILTER (WHERE suspicion_on IS NOT NULL AND diagnosis_on IS NOT NULL)::int AS com_diag,
            count(*) FILTER (WHERE suspicion_on IS NOT NULL AND diagnosis_on IS NOT NULL AND diagnosis_on - suspicion_on <= ${PRAZOS.DIAGNOSTICO})::int AS diag_prazo,
            count(*) FILTER (WHERE treatment_on IS NOT NULL)::int AS tratados,
            count(*) FILTER (WHERE treatment_on IS NOT NULL AND treatment_on - diagnosis_on <= ${PRAZOS.TRATAMENTO})::int AS trat_prazo,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY treatment_on - diagnosis_on) FILTER (WHERE treatment_on IS NOT NULL) AS mediana
       FROM navigation_cases WHERE opened_at > now() - interval '12 months'`);
  const { rows: bs } = await db.query(
    `SELECT barrier, count(*)::int AS n FROM navigation_events WHERE kind = 'barreira' AND recorded_at > now() - interval '12 months' GROUP BY barrier ORDER BY n DESC, barrier`);
  const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : null);
  const ativos = casos.filter((c) => c.situacao === 'ativo');
  return {
    casos,
    contagem: { ativos: ativos.length, com_alerta: ativos.filter((c) => c.alertas.length).length,
      fora_do_prazo: ativos.filter((c) => (c.prazo?.dias_restantes ?? 0) < 0).length, barreiras_abertas: ativos.reduce((s, c) => s + c.barreiras_abertas.length, 0) },
    indicadores: { casos_12m: i.casos as number, diagnostico_no_prazo_pct: pct(i.diag_prazo, i.com_diag), tratamento_no_prazo_pct: pct(i.trat_prazo, i.tratados),
      mediana_dias_tratamento: i.mediana === null ? null : Number(i.mediana),
      barreiras: bs.map((b: any) => ({ tipo: b.barrier as string, nome: BARREIRAS[b.barrier as keyof typeof BARREIRAS], n: b.n as number })) },
  };
}

export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`${C_SQL} WHERE c.id = $1`, [id]);
  if (!c) throw notFound('Caso de navegação');
  return view(c, await eventosDe(db, [id]), hojeDe(ctx));
}

export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${C_SQL} WHERE c.patient_id = $1 ORDER BY c.opened_at DESC`, [p.id]);
  const evs = await eventosDe(db, rows.map((c: any) => c.id)), hoje = hojeDe(ctx);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, casos: rows.map((c: any) => view(c, evs, hoje)) };
}

/** Resumo para o prontuário: o caso ativo, a etapa, o prazo e os alertas. */
export async function navegacaoDoPaciente(db: Db, ctx: Ctx, patientId: string) {
  const { rows: [c] } = await db.query(`${C_SQL} WHERE c.patient_id = $1 AND c.status = 'ativo'`, [patientId]);
  if (!c) return null;
  const v = view(c, await eventosDe(db, [c.id]), hojeDe(ctx));
  return { codigo: v.codigo, etapa: v.etapa, navegador: v.navegador.nome, prazo: v.prazo ? { marco: v.prazo.marco, ate: v.prazo.ate } : null, alertas: v.alertas };
}

// ---------------------------------------------------------------- registrar

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `navegacao_${ano}`]);
  return `NAV-${ano}-${String(c.value).padStart(6, '0')}`;
}

async function ativo(db: Db, id: string) {
  const { rows: [c] } = await db.query(`SELECT * FROM navigation_cases WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Caso de navegação');
  if (c.status !== 'ativo') throw new AppError(409, 'CASO_FECHADO', 'O caso de navegação está fechado');
  return c;
}

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof aberturaSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (!b.suspeita_em && !b.diagnostico_em) throw new AppError(422, 'SEM_MARCO', 'Informe a data da suspeita ou a do diagnóstico');
  const hoje = hojeDe(ctx);
  if ((b.suspeita_em ?? '') > hoje || (b.diagnostico_em ?? '') > hoje) throw new AppError(422, 'DATA_FUTURA', 'A data não pode ser no futuro');
  if (b.suspeita_em && b.diagnostico_em && b.diagnostico_em < b.suspeita_em) throw new AppError(422, 'FORA_DE_ORDEM', 'O diagnóstico não vem antes da suspeita');
  const { rows: [n] } = await db.query(`SELECT active FROM professionals WHERE id = $1`, [b.navegador_id]);
  if (!n?.active) throw new AppError(422, 'NAVEGADOR_INVALIDO', 'O(a) navegador(a) é um profissional ativo');
  const { rows: [aberto] } = await db.query(`SELECT code FROM navigation_cases WHERE patient_id = $1 AND status = 'ativo'`, [p.id]);
  if (aberto) throw new AppError(409, 'CASO_ABERTO', `O paciente já está em navegação (${aberto.code})`);
  const code = await codigo(db, ctx);
  const { rows: [c] } = await db.query(
    `INSERT INTO navigation_cases (tenant_id, code, patient_id, navigator_id, site, suspicion_on, diagnosis_on, notes, opened_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, code, p.id, b.navegador_id, b.localizacao, b.suspeita_em ?? null, b.diagnostico_em ?? null, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'navigation_case', entityId: c.id, action: 'abertura', newStatus: 'ativo', diff: { codigo: code, suspeita: b.suspeita_em ?? null, diagnostico: b.diagnostico_em ?? null } });
  return ver(db, ctx, c.id);
}

const ORDEM: Marco[] = ['diagnostico', 'estadiamento', 'plano', 'tratamento'];
export async function registrarMarco(db: Db, ctx: Ctx, id: string, b: z.infer<typeof marcoSchema>) {
  const c = await ativo(db, id);
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_FUTURA', 'A data não pode ser no futuro');
  if (c[COLUNA[b.marco]]) throw new AppError(409, 'MARCO_REGISTRADO', `${MARCOS[b.marco]} já registrado`);
  // o anterior obrigatório: diagnóstico antes de tudo; plano antes do tratamento (estadiamento é opcional)
  const antes = b.marco === 'diagnostico' ? null : b.marco === 'tratamento' ? 'plano' : 'diagnostico';
  if (antes && !c[COLUNA[antes as Marco]]) throw new AppError(422, 'FORA_DE_ORDEM', `Registre antes: ${MARCOS[antes as Marco]}`);
  const anteriores = [c.suspicion_on, ...ORDEM.slice(0, ORDEM.indexOf(b.marco)).map((m) => c[COLUNA[m]])].filter(Boolean) as string[];
  if (anteriores.some((d) => b.data < d)) throw new AppError(422, 'FORA_DE_ORDEM', 'A data não pode ser anterior à do marco anterior');
  await db.query(`INSERT INTO navigation_events (tenant_id, case_id, kind, milestone, milestone_on, summary, recorded_by) VALUES ($1,$2,'marco',$3,$4,$5,$6)`,
    [ctx.tenantId, id, b.marco, b.data, b.nota ?? MARCOS[b.marco], ator(ctx)]);
  const fim = b.marco === 'tratamento';
  await db.query(`UPDATE navigation_cases SET ${COLUNA[b.marco]} = $2${fim ? `, status = 'concluido', closed_on = $2` : ''} WHERE id = $1`, [id, b.data]);
  await audit(db, ctx, { entity: 'navigation_case', entityId: id, action: 'marco', newStatus: fim ? 'concluido' : 'ativo', diff: { marco: b.marco, data: b.data } });
  return ver(db, ctx, id);
}

export async function registrarContato(db: Db, ctx: Ctx, id: string, b: z.infer<typeof contatoSchema>) {
  await ativo(db, id);
  if (b.proximo_em && b.proximo_em < hojeDe(ctx)) throw new AppError(422, 'DATA_PASSADA', 'O próximo contato é hoje ou depois');
  await db.query(`INSERT INTO navigation_events (tenant_id, case_id, kind, channel, summary, next_contact_on, recorded_by) VALUES ($1,$2,'contato',$3,$4,$5,$6)`,
    [ctx.tenantId, id, b.canal, b.resumo, b.proximo_em ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'navigation_case', entityId: id, action: 'contato', diff: { canal: b.canal, proximo: b.proximo_em ?? null } });
  return ver(db, ctx, id);
}

export async function registrarBarreira(db: Db, ctx: Ctx, id: string, b: z.infer<typeof barreiraSchema>) {
  await ativo(db, id);
  await db.query(`INSERT INTO navigation_events (tenant_id, case_id, kind, barrier, summary, recorded_by) VALUES ($1,$2,'barreira',$3,$4,$5)`,
    [ctx.tenantId, id, b.tipo, b.descricao, ator(ctx)]);
  await audit(db, ctx, { entity: 'navigation_case', entityId: id, action: 'barreira', diff: { tipo: b.tipo } });
  return ver(db, ctx, id);
}

export async function resolverBarreira(db: Db, ctx: Ctx, barreiraId: string, b: z.infer<typeof resolucaoSchema>) {
  const { rows: [e] } = await db.query(`SELECT * FROM navigation_events WHERE id = $1 AND kind = 'barreira'`, [barreiraId]);
  if (!e) throw notFound('Barreira');
  await ativo(db, e.case_id);
  const { rows: [r] } = await db.query(`SELECT 1 FROM navigation_events WHERE barrier_id = $1`, [barreiraId]);
  if (r) throw new AppError(409, 'BARREIRA_RESOLVIDA', 'A barreira já foi resolvida');
  await db.query(`INSERT INTO navigation_events (tenant_id, case_id, kind, barrier_id, summary, recorded_by) VALUES ($1,$2,'resolucao',$3,$4,$5)`,
    [ctx.tenantId, e.case_id, barreiraId, b.resolucao, ator(ctx)]);
  await audit(db, ctx, { entity: 'navigation_case', entityId: e.case_id, action: 'resolucao', diff: { barreira: barreiraId, tipo: e.barrier } });
  return ver(db, ctx, e.case_id);
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  await ativo(db, id);
  if (b.motivo === 'outro' && !b.nota) throw new AppError(422, 'SEM_NOTA', 'Descreva o motivo');
  await db.query(`UPDATE navigation_cases SET status = 'encerrado', close_reason = $2, close_note = $3, closed_on = $4 WHERE id = $1`, [id, b.motivo, b.nota ?? null, hojeDe(ctx)]);
  await audit(db, ctx, { entity: 'navigation_case', entityId: id, action: 'encerramento', oldStatus: 'ativo', newStatus: 'encerrado', reason: b.motivo });
  return ver(db, ctx, id);
}
