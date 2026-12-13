/**
 * Fila cirúrgica (ADR-145).
 *  - Indicação cirúrgica com prioridade clínica e prazo-alvo: urgência (7 dias), oncológica (30), prioritária (60) ou
 *    eletiva (180); o prazo pode ser outro. Um item ativo por paciente e procedimento.
 *  - Pendências pré-operatórias: exames, risco cirúrgico, autorização do convênio e consentimento. Só agenda com as quatro.
 *  - Agenda no mapa cirúrgico pelo horário escolhido (mesmo procedimento e, se indicado, o mesmo cirurgião). A remarcação
 *    da agenda é seguida; cancelamento ou falta devolve o item para "a reagendar".
 *  - Ordem: quem espera agendamento primeiro, pela prioridade e pelos dias até o prazo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { decodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { createAppointment } from './appointments.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const addD = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const entre = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86_400_000);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const PRIORIDADES = { urgencia: { nome: 'Urgência', prazo: 7, ordem: 0 }, oncologica: { nome: 'Oncológica', prazo: 30, ordem: 1 },
  prioritaria: { nome: 'Prioritária', prazo: 60, ordem: 2 }, eletiva: { nome: 'Eletiva', prazo: 180, ordem: 3 } } as const;
export const PENDENCIAS = { exames: 'Exames pré-operatórios', risco_cirurgico: 'Risco cirúrgico', autorizacao: 'Autorização do convênio', consentimento: 'Consentimento' } as const;
type Prioridade = keyof typeof PRIORIDADES;
type Pendencia = keyof typeof PENDENCIAS;

export const itemSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  procedimento: z.string().trim().min(1).max(40),
  profissional_id: z.string().uuid().optional(),
  prioridade: z.enum(['urgencia', 'oncologica', 'prioritaria', 'eletiva']),
  prazo_dias: z.number().int().min(1).max(365).optional(),
  data_indicacao: data,
  cid: z.string().trim().toUpperCase().regex(/^[A-Z]\d{2}(\.?\d{1,2})?$/, 'CID inválido').optional(),
  lateralidade: z.enum(['direita', 'esquerda', 'bilateral', 'nao_se_aplica']).optional(),
  observacao: z.string().trim().max(500).optional(),
}).strict();
export const pendenciaSchema = z.object({
  item: z.enum(['exames', 'risco_cirurgico', 'autorizacao', 'consentimento']),
  feito: z.boolean(),
  referencia: z.string().trim().min(2).max(80).optional(),
}).strict();
export const prioridadeSchema = z.object({ prioridade: z.enum(['urgencia', 'oncologica', 'prioritaria', 'eletiva']), prazo_dias: z.number().int().min(1).max(365).optional(),
  motivo: z.string().trim().min(5).max(300) }).strict();
export const agendarSchema = z.object({
  slot_token: z.string().min(10),
  guia: z.object({ numero: z.string(), senha: z.string().optional(), validade: z.string().optional() }).optional(),
  aceita_particular: z.boolean().default(false),
  cirurgia: z.object({
    anestesia: z.string().optional(),
    equipe: z.array(z.object({ profissional_id: z.string().uuid(), papel: z.enum(['auxiliar', 'anestesista', 'instrumentador', 'enfermeiro']) })).default([]),
  }).optional(),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `fcr_${ano}`]);
  return `FCR-${ano}-${String(c.value).padStart(6, '0')}`;
}

// O agendamento atual segue a cadeia de remarcações da agenda.
const SQL = `SELECT q.*, p.name AS paciente, p.medical_record, pr.code AS procedimento_codigo, pr.name AS procedimento, pf.name AS profissional,
       ap.id AS ap_id, ap.protocol AS ap_protocolo, ap.status AS ap_status, ap.start_at AS ap_inicio
  FROM surgical_queue q JOIN patients p ON p.id = q.patient_id JOIN procedures pr ON pr.id = q.procedure_id LEFT JOIN professionals pf ON pf.id = q.professional_id
  LEFT JOIN LATERAL (
    WITH RECURSIVE ch AS (SELECT a.id, a.protocol, a.status, a.start_at, 0 AS d FROM appointments a WHERE a.id = q.appointment_id
                          UNION ALL SELECT n.id, n.protocol, n.status, n.start_at, ch.d + 1 FROM appointments n JOIN ch ON n.rescheduled_from = ch.id WHERE ch.d < 10)
    SELECT * FROM ch ORDER BY d DESC LIMIT 1) ap ON true`;

function situacao(q: any) {
  if (q.status === 'removido') return 'removido';
  if (q.status === 'aguardando') return 'aguardando';
  if (q.ap_status === 'realizado') return 'realizada';
  if (['cancelado', 'faltou'].includes(q.ap_status)) return 'a_reagendar';
  return 'agendada';
}
const SITUACAO = { aguardando: 'aguardando', agendada: 'agendada', realizada: 'realizada', a_reagendar: 'a reagendar', removido: 'retirada da fila' } as const;

function view(q: any, ctx: Ctx) {
  const hoje = hojeDe(ctx);
  const ind = String(q.indicated_on);
  const prazo = addD(ind, q.target_days);
  const sit = situacao(q);
  const chk = q.checklist ?? {};
  const pend = (Object.keys(PENDENCIAS) as Pendencia[]).map((k) => ({ item: k, nome: PENDENCIAS[k], feito: !!chk[k], em: chk[k]?.em ?? null, por: chk[k]?.por ?? null, referencia: chk[k]?.referencia ?? null }));
  const diaAg = q.ap_inicio ? new Date(q.ap_inicio).toLocaleDateString('sv-SE', { timeZone: ctx.timezone }) : null;
  const alertas: string[] = [];
  if (['aguardando', 'a_reagendar'].includes(sit) && hoje > prazo) alertas.push(`Prazo vencido há ${entre(prazo, hoje)} dia(s)`);
  if (sit === 'agendada' && diaAg && diaAg > prazo) alertas.push(`Agendada ${entre(prazo, diaAg)} dia(s) depois do prazo`);
  if (sit === 'a_reagendar') alertas.push(`Agendamento ${q.ap_protocolo} ${q.ap_status}: reagendar`);
  return {
    id: q.id as string, codigo: q.code as string, paciente: { id: q.patient_id as string, nome: q.paciente as string, prontuario: q.medical_record as string },
    procedimento: { id: q.procedure_id as string, codigo: q.procedimento_codigo as string, nome: q.procedimento as string },
    cirurgiao: q.professional_id ? { id: q.professional_id as string, nome: q.profissional as string } : null,
    prioridade: q.priority as Prioridade, prioridade_nome: PRIORIDADES[q.priority as Prioridade].nome, prazo_dias: q.target_days as number,
    data_indicacao: ind, prazo, dias_de_espera: entre(ind, sit === 'realizada' && diaAg ? diaAg : hoje), dias_para_o_prazo: entre(hoje, prazo),
    cid: q.cid as string | null, lateralidade: q.laterality as string | null, observacao: q.notes as string | null,
    pendencias: pend, pronto: pend.every((p) => p.feito), status: q.status as string, situacao: sit, situacao_nome: SITUACAO[sit],
    agendamento: q.ap_id ? { id: q.ap_id as string, protocolo: q.ap_protocolo as string, status: q.ap_status as string, inicio: q.ap_inicio as Date, dia: diaAg } : null,
    alertas, criado: { em: q.created_at as Date, por: q.created_by as string },
    retirada: q.removed_at ? { em: q.removed_at as Date, por: q.removed_by as string, motivo: q.remove_reason as string } : null,
  };
}
const ordem = (a: ReturnType<typeof view>, b: ReturnType<typeof view>) => {
  const espera = (x: typeof a) => (['aguardando', 'a_reagendar'].includes(x.situacao) ? 0 : 1);
  return espera(a) - espera(b) || PRIORIDADES[a.prioridade].ordem - PRIORIDADES[b.prioridade].ordem || a.dias_para_o_prazo - b.dias_para_o_prazo;
};

export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [q] } = await db.query(`${SQL} WHERE q.id = $1`, [id]);
  if (!q) throw notFound('Item da fila cirúrgica');
  return view(q, ctx);
}

export async function incluir(db: Db, ctx: Ctx, b: z.infer<typeof itemSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1) FOR UPDATE`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const { rows: [pr] } = await db.query(`SELECT id, code, appointment_type FROM procedures WHERE (code = $1 OR id::text = $1) AND active`, [b.procedimento]);
  if (!pr) throw new AppError(404, 'PROCEDIMENTO_NAO_ENCONTRADO', `Procedimento ${b.procedimento} não encontrado`);
  if (pr.appointment_type !== 'cirurgia') throw new AppError(422, 'PROCEDIMENTO_INVALIDO', `${pr.code} não é cirurgia`);
  if (b.profissional_id) {
    const { rows: [pf] } = await db.query(`SELECT id FROM professionals WHERE id = $1 AND active`, [b.profissional_id]);
    if (!pf) throw new AppError(404, 'PROFISSIONAL_NAO_ENCONTRADO', 'Cirurgião não encontrado');
  }
  if (b.data_indicacao > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A indicação não pode ser no futuro');
  const { rows: dup } = await db.query(`${SQL} WHERE q.patient_id = $1 AND q.procedure_id = $2 AND q.status <> 'removido'`, [p.id, pr.id]);
  const ativo = dup.map((d: any) => view(d, ctx)).find((d) => d.situacao !== 'realizada');
  if (ativo) throw new AppError(409, 'JA_NA_FILA', `O paciente já está na fila para este procedimento (${ativo.codigo})`);
  const cod = await codigo(db, ctx);
  const { rows: [q] } = await db.query(
    `INSERT INTO surgical_queue (tenant_id, code, patient_id, procedure_id, professional_id, priority, target_days, indicated_on, cid, laterality, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, cod, p.id, pr.id, b.profissional_id ?? null, b.prioridade, b.prazo_dias ?? PRIORIDADES[b.prioridade].prazo, b.data_indicacao,
     b.cid ?? null, b.lateralidade ?? null, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'surgical_queue', entityId: q.id, action: 'inclusao', newStatus: 'aguardando', diff: { codigo: cod, procedimento: pr.code, prioridade: b.prioridade } });
  return ver(db, ctx, q.id);
}

async function travar(db: Db, id: string) {
  const { rows: [q] } = await db.query(`SELECT * FROM surgical_queue WHERE id = $1 FOR UPDATE`, [id]);
  if (!q) throw notFound('Item da fila cirúrgica');
  if (q.status === 'removido') throw new AppError(409, 'RETIRADO_DA_FILA', 'O item foi retirado da fila');
  return q;
}

export async function pendencia(db: Db, ctx: Ctx, id: string, b: z.infer<typeof pendenciaSchema>) {
  const q = await travar(db, id);
  const chk = { ...(q.checklist ?? {}) };
  if (b.feito) chk[b.item] = { em: new Date().toISOString(), por: ator(ctx), referencia: b.referencia ?? null };
  else delete chk[b.item];
  if (b.item === 'autorizacao' && b.feito && !b.referencia) throw new AppError(422, 'REFERENCIA_OBRIGATORIA', 'Informe o número da autorização (ou "particular")');
  await db.query(`UPDATE surgical_queue SET checklist = $2 WHERE id = $1`, [id, JSON.stringify(chk)]);
  await audit(db, ctx, { entity: 'surgical_queue', entityId: id, action: 'pendencia', diff: { item: b.item, feito: b.feito, referencia: b.referencia ?? null } });
  return ver(db, ctx, id);
}

export async function reclassificar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof prioridadeSchema>) {
  const q = await travar(db, id);
  const prazo = b.prazo_dias ?? PRIORIDADES[b.prioridade].prazo;
  if (q.priority === b.prioridade && q.target_days === prazo) throw new AppError(422, 'SEM_MUDANCA', 'A prioridade e o prazo são os mesmos');
  await db.query(`UPDATE surgical_queue SET priority = $2, target_days = $3 WHERE id = $1`, [id, b.prioridade, prazo]);
  await audit(db, ctx, { entity: 'surgical_queue', entityId: id, action: 'reclassificacao', reason: b.motivo,
    diff: { de: { prioridade: q.priority, prazo: q.target_days }, para: { prioridade: b.prioridade, prazo } } });
  return ver(db, ctx, id);
}

export async function agendar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof agendarSchema>) {
  await travar(db, id);
  const atual = await ver(db, ctx, id);
  if (!['aguardando', 'a_reagendar'].includes(atual.situacao)) throw new AppError(409, 'JA_AGENDADA', `A cirurgia está ${atual.situacao_nome}${atual.agendamento ? ` (${atual.agendamento.protocolo})` : ''}`);
  const faltam = atual.pendencias.filter((p) => !p.feito);
  if (faltam.length) throw new AppError(409, 'PENDENCIAS_PREOP', `Pendências pré-operatórias: ${faltam.map((p) => p.nome.toLowerCase()).join(', ')}`);
  const s = decodeSlot(b.slot_token, ctx.tenantId);
  if (s.pc !== atual.procedimento.id) throw new AppError(422, 'PROCEDIMENTO_DIFERENTE', `O horário é de outro procedimento: use ${atual.procedimento.codigo}`);
  if (atual.cirurgiao && s.pf !== atual.cirurgiao.id) throw new AppError(422, 'CIRURGIAO_DIFERENTE', `O horário é de outro cirurgião: a indicação é de ${atual.cirurgiao.nome}`);
  const lat = atual.lateralidade as 'direita' | 'esquerda' | 'bilateral' | 'nao_se_aplica' | null;
  const ap = await createAppointment(db, ctx, { slot_token: b.slot_token, paciente: { id: atual.paciente.id }, guia: b.guia, aceita_particular: b.aceita_particular,
    observacoes: `Fila cirúrgica ${atual.codigo}`, cirurgia: { anestesia: b.cirurgia?.anestesia, lateralidade: lat ?? undefined, equipe: b.cirurgia?.equipe ?? [] } });
  await db.query(`UPDATE surgical_queue SET status = 'agendado', appointment_id = $2 WHERE id = $1`, [id, ap.id]);
  await audit(db, ctx, { entity: 'surgical_queue', entityId: id, action: 'agendamento', oldStatus: atual.situacao, newStatus: 'agendado',
    diff: { agendamento: ap.protocolo, inicio: ap.inicio, dias_de_espera: atual.dias_de_espera } });
  return ver(db, ctx, id);
}

export async function retirar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  await travar(db, id);
  const atual = await ver(db, ctx, id);
  if (atual.situacao === 'agendada') throw new AppError(409, 'AGENDADA_NA_AGENDA', `Cancele antes o agendamento ${atual.agendamento!.protocolo}`);
  if (atual.situacao === 'realizada') throw new AppError(409, 'JA_REALIZADA', 'A cirurgia já foi realizada');
  await db.query(`UPDATE surgical_queue SET status = 'removido', removed_at = now(), removed_by = $2, remove_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'surgical_queue', entityId: id, action: 'retirada', oldStatus: atual.situacao, newStatus: 'removido', reason: b.motivo });
  return ver(db, ctx, id);
}

export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE q.patient_id = $1 ORDER BY q.created_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, itens: rows.map((r: any) => view(r, ctx)) };
}

/** Painel: a fila ativa (sem as realizadas há mais de 30 dias), na ordem de atendimento. */
export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(`${SQL} WHERE q.status <> 'removido' ORDER BY q.indicated_on LIMIT 500`);
  const hoje = hojeDe(ctx);
  const itens = rows.map((r: any) => view(r, ctx)).filter((i) => i.situacao !== 'realizada' || (i.agendamento?.dia ?? hoje) >= addD(hoje, -30)).sort(ordem);
  const espera = itens.filter((i) => ['aguardando', 'a_reagendar'].includes(i.situacao));
  const realizadas = itens.filter((i) => i.situacao === 'realizada');
  return {
    contagem: { na_fila: espera.length, prontos: espera.filter((i) => i.pronto).length, vencidos: espera.filter((i) => i.dias_para_o_prazo < 0).length,
      agendadas: itens.filter((i) => i.situacao === 'agendada').length, a_reagendar: itens.filter((i) => i.situacao === 'a_reagendar').length,
      espera_media_realizadas: realizadas.length ? Math.round(realizadas.reduce((s, i) => s + i.dias_de_espera, 0) / realizadas.length) : null,
      por_prioridade: Object.fromEntries((Object.keys(PRIORIDADES) as Prioridade[]).map((k) => [k, espera.filter((i) => i.prioridade === k).length])) },
    itens, prioridades: PRIORIDADES, pendencias: PENDENCIAS,
  };
}
