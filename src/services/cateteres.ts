/**
 * Cateter venoso de longa permanência (ADR-113): port-a-cath, PICC e cateter tunelizado.
 *  - Implante: tipo, local, lúmens, data, quem implantou, marca e lote, ponta confirmada por imagem. Um port-a-cath ativo
 *    por paciente. O intervalo de manutenção vem do tipo (port-a-cath 28 dias sem uso; PICC e tunelizado 7 dias), e
 *    pode ser ajustado pelo protocolo do serviço.
 *  - Registros (enfermeiro ativo): uso e manutenção (com refluxo e o flush, salina ou heparina), curativo e complicação
 *    (obstrução, infecção local ou de corrente sanguínea, trombose, deslocamento, extravasamento, dor), com a conduta.
 *    Uso, manutenção e curativo zeram o prazo. Sem refluxo, fica o alerta de obstrução.
 *  - Retirada com motivo (fim do tratamento, infecção, obstrução, trombose, ...); retirado não muda.
 *  - Fila: manutenção vencida primeiro. Indicadores: ativos, vencidos, complicações em 30 dias, retiradas por
 *    complicação em 12 meses. O paciente vê no portal o cateter e a data da próxima manutenção.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const k = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

export const TIPOS = { port_a_cath: 'Port-a-cath', picc: 'PICC', tunelizado: 'Cateter tunelizado' } as const;
export const INTERVALO = { port_a_cath: 28, picc: 7, tunelizado: 7 } as const;
export const COMPLICACOES = { obstrucao_parcial: 'Obstrução parcial', obstrucao_total: 'Obstrução total', infeccao_local: 'Infecção local (sítio ou túnel)',
  infeccao_corrente: 'Infecção de corrente sanguínea', trombose: 'Trombose', deslocamento: 'Deslocamento', extravasamento: 'Extravasamento', dor_local: 'Dor local' } as const;
export const RETIRADA = { fim_tratamento: 'Fim do tratamento', infeccao: 'Infecção', obstrucao: 'Obstrução', trombose: 'Trombose', deslocamento: 'Deslocamento',
  extravasamento: 'Extravasamento', obito: 'Óbito', outro: 'Outro' } as const;
const RETIRADA_POR_COMPLICACAO = ['infeccao', 'obstrucao', 'trombose', 'deslocamento', 'extravasamento'];

export const implanteSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  tipo: z.enum(k(TIPOS)),
  local: z.string().trim().min(3).max(80),
  lumens: z.number().int().min(1).max(3).default(1),
  implantado_em: dia,
  implantado_por: z.string().trim().min(3).max(120),
  marca: z.string().trim().min(2).max(80).optional(),
  lote: z.string().trim().min(1).max(40).optional(),
  ponta_confirmada: z.boolean().default(false),
  intervalo_dias: z.number().int().min(3).max(90).optional(),
  observacao: z.string().trim().min(3).max(1000).optional(),
}).strict();
export const registroSchema = z.object({
  tipo: z.enum(['uso', 'manutencao', 'curativo', 'complicacao']),
  profissional_id: z.string().uuid(),
  em: z.string().datetime({ offset: true }).optional(),
  refluxo: z.boolean().optional(),
  flush: z.enum(['salina', 'heparina']).optional(),
  agulha: z.string().trim().min(2).max(40).optional(),
  complicacao: z.enum(k(COMPLICACOES)).optional(),
  conduta: z.string().trim().min(3).max(500).optional(),
  observacao: z.string().trim().min(3).max(1000).optional(),
}).strict();
export const retiradaSchema = z.object({ data: dia, motivo: z.enum(k(RETIRADA)), nota: z.string().trim().min(3).max(500).optional() }).strict();
export const listaSchema = z.object({ situacao: z.enum(['ativos', 'vencidos', 'retirados', 'todos']).default('ativos'), busca: z.string().trim().max(40).optional() });

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `cvc_${ano}`]);
  return `CVC-${ano}-${String(c.value).padStart(6, '0')}`;
}

// ---------------------------------------------------------------- consultar

const D_SQL = `
  SELECT d.*, p.name AS paciente, p.medical_record,
         (SELECT max(e.occurred_at) FROM vascular_device_events e WHERE e.device_id = d.id AND e.kind IN ('uso','manutencao','curativo')) AS ultima_manutencao,
         (SELECT e.reflux FROM vascular_device_events e WHERE e.device_id = d.id AND e.kind IN ('uso','manutencao') ORDER BY e.occurred_at DESC LIMIT 1) AS ultimo_refluxo,
         (SELECT count(*) FROM vascular_device_events e WHERE e.device_id = d.id AND e.kind = 'complicacao')::int AS complicacoes
    FROM vascular_devices d JOIN patients p ON p.id = d.patient_id`;

function view(d: any, eventos?: any[]) {
  const base = d.ultima_manutencao ? new Date(d.ultima_manutencao) : new Date(`${d.implanted_on}T12:00:00Z`);
  const proxima = new Date(base.getTime() + d.interval_days * 86_400_000);
  const ativo = d.status === 'ativo';
  const alertas: string[] = [];
  if (ativo && proxima < new Date()) alertas.push(`Manutenção vencida desde ${proxima.toISOString().slice(0, 10).split('-').reverse().join('/')}`);
  if (ativo && d.ultimo_refluxo === false) alertas.push('Sem refluxo no último uso: avaliar obstrução');
  if (ativo && !d.tip_confirmed) alertas.push('Posição da ponta não confirmada por imagem');
  return {
    id: d.id as string, codigo: d.code as string, situacao: d.status as 'ativo' | 'retirado',
    paciente: { id: d.patient_id as string, nome: d.paciente as string, prontuario: d.medical_record as string },
    tipo: d.kind as keyof typeof TIPOS, local: d.site as string, lumens: d.lumens as number, implantado_em: d.implanted_on as string, implantado_por: d.implanted_by as string,
    marca: d.brand as string | null, lote: d.lot as string | null, ponta_confirmada: d.tip_confirmed as boolean, intervalo_dias: d.interval_days as number,
    observacao: d.notes as string | null,
    ultima_manutencao: d.ultima_manutencao as Date | null, proxima_manutencao: ativo ? proxima : null, vencido: ativo && proxima < new Date(),
    dias_de_uso: Math.max(0, Math.round(((d.removed_on ? new Date(`${d.removed_on}T12:00:00Z`) : new Date()).getTime() - new Date(`${d.implanted_on}T12:00:00Z`).getTime()) / 86_400_000)),
    complicacoes: d.complicacoes as number,
    retirada: d.removed_on ? { data: d.removed_on as string, motivo: d.removal_reason as keyof typeof RETIRADA, nota: d.removal_note as string | null, por: d.removed_by as string } : null,
    alertas,
    ...(eventos ? { registros: eventos.map((e) => ({
      id: e.id as string, tipo: e.kind as string, em: e.occurred_at as Date, profissional: e.profissional as string, refluxo: e.reflux as boolean | null,
      flush: e.flush as string | null, agulha: e.needle as string | null, complicacao: e.complication as string | null, conduta: e.conduct as string | null,
      observacao: e.notes as string | null, registrado_por: e.recorded_by as string,
    })) } : {}),
  };
}
export type Cateter = ReturnType<typeof view>;

export async function ver(db: Db, id: string) {
  const { rows: [d] } = await db.query(`${D_SQL} WHERE d.id = $1`, [id]);
  if (!d) throw notFound('Cateter');
  const { rows: es } = await db.query(`SELECT e.*, pr.name AS profissional FROM vascular_device_events e JOIN professionals pr ON pr.id = e.professional_id
    WHERE e.device_id = $1 ORDER BY e.occurred_at DESC`, [id]);
  return view(d, es);
}

export async function listar(db: Db, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `${D_SQL} WHERE ($1 = 'todos' OR ($1 IN ('ativos','vencidos') AND d.status = 'ativo') OR ($1 = 'retirados' AND d.status = 'retirado'))
       AND ($2::text IS NULL OR upper(p.medical_record) = upper($2) OR upper(d.code) = upper($2)) ORDER BY d.implanted_on DESC LIMIT 500`,
    [q.situacao, q.busca || null]);
  let lista = rows.map((d: any) => view(d));
  if (q.situacao === 'vencidos') lista = lista.filter((c) => c.vencido);
  lista.sort((a, b) => Number(b.vencido) - Number(a.vencido) || (a.proxima_manutencao && b.proxima_manutencao ? +a.proxima_manutencao - +b.proxima_manutencao : 0));
  const { rows: [i] } = await db.query(
    `SELECT (SELECT count(*) FROM vascular_devices WHERE status = 'ativo')::int AS ativos,
            (SELECT count(*) FROM vascular_device_events WHERE kind = 'complicacao' AND occurred_at > now() - interval '30 days')::int AS complicacoes_30d,
            (SELECT count(*) FROM vascular_device_events WHERE complication = 'infeccao_corrente' AND occurred_at > now() - interval '30 days')::int AS infeccoes_30d,
            (SELECT count(*) FROM vascular_devices WHERE status = 'retirado' AND removed_on > ${HOJE_SQL} - 365)::int AS retirados_12m,
            (SELECT count(*) FROM vascular_devices WHERE status = 'retirado' AND removed_on > ${HOJE_SQL} - 365 AND removal_reason = ANY($1))::int AS retirados_complicacao_12m`,
    [RETIRADA_POR_COMPLICACAO]);
  const { rows: ativos } = await db.query(`${D_SQL} WHERE d.status = 'ativo'`);
  return {
    cateteres: lista,
    indicadores: {
      ativos: i.ativos as number, vencidos: ativos.map((d: any) => view(d)).filter((c) => c.vencido).length,
      complicacoes_30d: i.complicacoes_30d as number, infeccoes_corrente_30d: i.infeccoes_30d as number,
      retirados_12m: i.retirados_12m as number,
      retirada_por_complicacao_pct: i.retirados_12m ? Math.round((100 * i.retirados_complicacao_12m) / i.retirados_12m) : null,
    },
  };
}

/** Cateteres ativos do paciente: alerta para o prontuário e para o portal. */
export async function ativosDoPaciente(db: Db, patientId: string) {
  const { rows } = await db.query(`${D_SQL} WHERE d.patient_id = $1 AND d.status = 'ativo' ORDER BY d.implanted_on`, [patientId]);
  return rows.map((d: any) => view(d)).map((c) => ({ codigo: c.codigo, tipo: c.tipo, nome: TIPOS[c.tipo], local: c.local, implantado_em: c.implantado_em,
    proxima_manutencao: c.proxima_manutencao, vencido: c.vencido, alertas: c.alertas }));
}

// ---------------------------------------------------------------- registrar

export async function implantar(db: Db, ctx: Ctx, b: z.infer<typeof implanteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (b.implantado_em > hojeDe(ctx)) throw new AppError(422, 'DATA_FUTURA', 'O implante não pode ser no futuro');
  if (b.tipo === 'port_a_cath') {
    const { rows: [ja] } = await db.query(`SELECT code FROM vascular_devices WHERE patient_id = $1 AND kind = 'port_a_cath' AND status = 'ativo'`, [p.id]);
    if (ja) throw new AppError(409, 'PORT_ATIVO', `O paciente já tem o port-a-cath ${ja.code} ativo: registre a retirada antes`);
  }
  const code = await codigo(db, ctx);
  const { rows: [d] } = await db.query(
    `INSERT INTO vascular_devices (tenant_id, code, patient_id, kind, site, lumens, implanted_on, implanted_by, brand, lot, tip_confirmed, interval_days, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.tenantId, code, p.id, b.tipo, b.local, b.lumens, b.implantado_em, b.implantado_por, b.marca ?? null, b.lote ?? null, b.ponta_confirmada,
     b.intervalo_dias ?? INTERVALO[b.tipo], b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'vascular_device', entityId: d.id, action: 'implante', newStatus: 'ativo', diff: { codigo: code, tipo: b.tipo, local: b.local } });
  return ver(db, d.id);
}

async function ativo(db: Db, id: string) {
  const { rows: [d] } = await db.query(`SELECT * FROM vascular_devices WHERE id = $1 FOR UPDATE`, [id]);
  if (!d) throw notFound('Cateter');
  if (d.status !== 'ativo') throw new AppError(409, 'CATETER_RETIRADO', 'O cateter já foi retirado');
  return d;
}

export async function registrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof registroSchema>) {
  const d = await ativo(db, id);
  const { rows: [pr] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr?.active || pr.kind !== 'enfermeiro') throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'O registro é de um enfermeiro ativo');
  if (b.em && new Date(b.em) > new Date(Date.now() + 5 * 60_000)) throw new AppError(422, 'DATA_FUTURA', 'O registro não pode ser no futuro');
  if (b.em && b.em.slice(0, 10) < d.implanted_on) throw new AppError(422, 'ANTES_DO_IMPLANTE', 'O registro é anterior ao implante');
  if (['uso', 'manutencao'].includes(b.tipo) && (b.refluxo === undefined || !b.flush))
    throw new AppError(422, 'REFLUXO_FLUSH', 'Uso e manutenção pedem o refluxo (presente ou não) e o flush (salina ou heparina)');
  if (b.tipo === 'complicacao' && (!b.complicacao || !b.conduta)) throw new AppError(422, 'COMPLICACAO', 'Informe a complicação e a conduta');
  if (b.tipo !== 'complicacao' && b.complicacao) throw new AppError(422, 'COMPLICACAO', 'Registre a complicação como tipo "complicação"');
  const { rows: [e] } = await db.query(
    `INSERT INTO vascular_device_events (tenant_id, device_id, kind, occurred_at, professional_id, reflux, flush, needle, complication, conduct, notes, recorded_by)
     VALUES ($1,$2,$3,coalesce($4::timestamptz, now()),$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, id, b.tipo, b.em ?? null, b.profissional_id, ['uso', 'manutencao'].includes(b.tipo) ? b.refluxo : (b.refluxo ?? null),
     ['uso', 'manutencao'].includes(b.tipo) ? b.flush : (b.flush ?? null), b.agulha ?? null, b.complicacao ?? null, b.conduta ?? null, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'vascular_device', entityId: id, action: b.tipo, diff: { registro: e.id, refluxo: b.refluxo ?? null, complicacao: b.complicacao ?? null } });
  return ver(db, id);
}

export async function retirar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof retiradaSchema>) {
  const d = await ativo(db, id);
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_FUTURA', 'A retirada não pode ser no futuro');
  if (b.data < d.implanted_on) throw new AppError(422, 'ANTES_DO_IMPLANTE', 'A retirada é anterior ao implante');
  if (b.motivo === 'outro' && !b.nota) throw new AppError(422, 'SEM_NOTA', 'Explique o motivo da retirada');
  await db.query(`UPDATE vascular_devices SET status = 'retirado', removed_on = $2, removal_reason = $3, removal_note = $4, removed_by = $5 WHERE id = $1`,
    [id, b.data, b.motivo, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'vascular_device', entityId: id, action: 'retirada', oldStatus: 'ativo', newStatus: 'retirado', reason: b.nota ?? b.motivo, diff: { motivo: b.motivo } });
  return ver(db, id);
}
