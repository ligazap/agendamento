/**
 * Profilaxia primária com G-CSF (ADR-131).
 *  - Risco de neutropenia febril do protocolo terapêutico (alto > 20%, intermediário 10 a 20%, baixo < 10%), definido
 *    pela farmácia.
 *  - Avaliação por paciente e protocolo: fatores do paciente (idade ≥ 65 entra sozinha). Alto, ou intermediário com
 *    pelo menos um fator, indica a profilaxia primária (ASCO/EORTC/NCCN).
 *  - Decisão registrada uma vez: prescrita (filgrastim ou pegfilgrastim) ou não prescrita com motivo.
 *  - Na prescrição de QT: protocolo de risco alto ou intermediário sem avaliação (180 dias); indicada sem decisão;
 *    profilaxia prescrita (informativo).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const RISCOS = { alto: 'Alto (> 20%)', intermediario: 'Intermediário (10 a 20%)', baixo: 'Baixo (< 10%)' } as const;
export const FATORES = { idade_65: 'Idade ≥ 65 anos', nf_previa: 'Neutropenia febril prévia', doenca_avancada: 'Doença avançada', infiltracao_medula: 'Infiltração da medula óssea',
  ecog_2: 'ECOG ≥ 2', cirurgia_ferida: 'Cirurgia ou ferida aberta recente', comorbidade: 'Comorbidade (renal, hepática, cardíaca)', tratamento_previo: 'QT ou RT prévia extensa',
  hiv: 'HIV', desnutricao: 'Desnutrição' } as const;
export const AGENTES = { filgrastim: 'Filgrastim 5 mcg/kg/dia (D+1 a D+5 ou até a recuperação)', pegfilgrastim: 'Pegfilgrastim 6 mg, dose única no D+1' } as const;

export const riscoProtocoloSchema = z.object({ risco: z.enum(Object.keys(RISCOS) as [keyof typeof RISCOS]).nullable() }).strict();
export const avaliacaoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  protocolo_id: z.string().uuid(),
  data: data,
  fatores: z.array(z.enum(Object.keys(FATORES) as [keyof typeof FATORES])).max(10).default([]),
  idade: z.number().int().min(0).max(120).optional(),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const decisaoSchema = z.object({
  decisao: z.enum(['prescrita', 'nao_prescrita']),
  agente: z.enum(Object.keys(AGENTES) as [keyof typeof AGENTES]).optional(),
  motivo: z.string().trim().min(5).max(500).optional(),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

export const indicada = (risco: keyof typeof RISCOS, fatores: string[]) => risco === 'alto' || (risco === 'intermediario' && fatores.length > 0);
const idadeDe = (nasc: string | null, hoje: string) => {
  if (!nasc) return null;
  const [a, m, d] = nasc.split('-').map(Number), [ha, hm, hd] = hoje.split('-').map(Number);
  return ha - a - (hm < m || (hm === m && hd < d) ? 1 : 0);
};

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `gcsf_${ano}`]);
  return `GCS-${ano}-${String(c.value).padStart(6, '0')}`;
}

const view = (a: any) => ({
  id: a.id as string, codigo: a.code as string, paciente: { id: a.patient_id as string, nome: a.paciente as string, prontuario: a.medical_record as string },
  protocolo: { id: a.protocol_id as string, codigo: a.protocolo as string, nome: a.protocolo_nome as string }, data: a.assessed_on as string,
  risco_nf: a.fn_risk as string, risco_nf_nome: RISCOS[a.fn_risk as keyof typeof RISCOS], fatores: (a.patient_factors as string[]).map((f) => FATORES[f as keyof typeof FATORES]),
  indicada: a.indicated as boolean, observacao: a.notes as string | null, registrada: { em: a.recorded_at as Date, por: a.recorded_by as string },
  decisao: a.decided_at ? { decisao: a.decision as string, agente: a.agent as string | null, agente_nome: a.agent ? AGENTES[a.agent as keyof typeof AGENTES] : null,
    motivo: a.decision_reason as string | null, em: a.decided_at as Date, por: a.decided_by as string } : null,
  alertas: !a.invalidated_at && a.indicated && !a.decided_at ? ['G-CSF indicado: registrar a decisão sobre a profilaxia primária'] : [],
  invalidacao: a.invalidated_at ? { em: a.invalidated_at as Date, por: a.invalidated_by as string, motivo: a.invalidate_reason as string } : null,
});
const SQL = `SELECT g.*, p.name AS paciente, p.medical_record, t.code AS protocolo, t.name AS protocolo_nome
  FROM gcsf_assessments g JOIN patients p ON p.id = g.patient_id JOIN therapy_protocols t ON t.id = g.protocol_id`;

export async function ver(db: Db, id: string) {
  const { rows: [a] } = await db.query(`${SQL} WHERE g.id = $1`, [id]);
  if (!a) throw notFound('Avaliação de G-CSF');
  return view(a);
}

export async function definirRiscoProtocolo(db: Db, ctx: Ctx, protocoloId: string, b: z.infer<typeof riscoProtocoloSchema>) {
  const { rows: [t] } = await db.query(`SELECT code, fn_risk FROM therapy_protocols WHERE id = $1 FOR UPDATE`, [protocoloId]);
  if (!t) throw notFound('Protocolo terapêutico');
  await db.query(`UPDATE therapy_protocols SET fn_risk = $2 WHERE id = $1`, [protocoloId, b.risco]);
  await audit(db, ctx, { entity: 'therapy_protocol', entityId: protocoloId, action: 'risco_neutropenia_febril', oldStatus: t.fn_risk ?? undefined, newStatus: b.risco ?? undefined, diff: { protocolo: t.code } });
  return { id: protocoloId, codigo: t.code as string, risco_nf: b.risco };
}

export async function avaliar(db: Db, ctx: Ctx, b: z.infer<typeof avaliacaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, birth_date FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const { rows: [t] } = await db.query(`SELECT code, fn_risk FROM therapy_protocols WHERE id = $1`, [b.protocolo_id]);
  if (!t) throw notFound('Protocolo terapêutico');
  if (!t.fn_risk) throw new AppError(422, 'PROTOCOLO_SEM_RISCO', `O protocolo ${t.code} não tem o risco de neutropenia febril definido (farmácia)`);
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data da avaliação não pode ser futura');
  const idade = b.idade ?? idadeDe(p.birth_date, b.data);
  const fatores = new Set<string>(b.fatores.filter((f) => f !== 'idade_65'));
  if (idade !== null && idade >= 65) fatores.add('idade_65');
  const lista = Object.keys(FATORES).filter((f) => fatores.has(f));
  const ind = indicada(t.fn_risk, lista);
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO gcsf_assessments (tenant_id, code, patient_id, protocol_id, assessed_on, fn_risk, patient_factors, indicated, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [ctx.tenantId, cod, p.id, b.protocolo_id, b.data, t.fn_risk, lista, ind, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'gcsf_assessment', entityId: r.id, action: 'avaliacao', newStatus: ind ? 'indicada' : 'nao_indicada', diff: { codigo: cod, protocolo: t.code, risco: t.fn_risk, fatores: lista } });
  return ver(db, r.id);
}

export async function decidir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof decisaoSchema>) {
  const { rows: [a] } = await db.query(`SELECT decided_at, invalidated_at FROM gcsf_assessments WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Avaliação de G-CSF');
  if (a.invalidated_at) throw new AppError(409, 'INVALIDADA', 'A avaliação foi invalidada');
  if (a.decided_at) throw new AppError(409, 'JA_DECIDIDA', 'A decisão sobre o G-CSF já foi registrada');
  if (b.decisao === 'prescrita' && !b.agente) throw new AppError(422, 'AGENTE_OBRIGATORIO', 'Informe o G-CSF (filgrastim ou pegfilgrastim)');
  if (b.decisao !== 'prescrita' && b.agente) throw new AppError(422, 'AGENTE_INDEVIDO', 'G-CSF só com a decisão de prescrever');
  if (b.decisao !== 'prescrita' && !b.motivo) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'Informe o motivo de não prescrever');
  await db.query(`UPDATE gcsf_assessments SET decision = $2, agent = $3, decision_reason = $4, decided_by = $5, decided_at = now() WHERE id = $1`,
    [id, b.decisao, b.agente ?? null, b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'gcsf_assessment', entityId: id, action: 'decisao', newStatus: b.decisao, reason: b.motivo, diff: { agente: b.agente ?? null } });
  return ver(db, id);
}

export async function invalidar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [a] } = await db.query(`SELECT invalidated_at FROM gcsf_assessments WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Avaliação de G-CSF');
  if (a.invalidated_at) throw new AppError(409, 'JA_INVALIDADA', 'A avaliação já foi invalidada');
  await db.query(`UPDATE gcsf_assessments SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'gcsf_assessment', entityId: id, action: 'invalidacao', reason: b.motivo });
  return ver(db, id);
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE g.patient_id = $1 ORDER BY g.assessed_on DESC, g.recorded_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, avaliacoes: rows.map(view) };
}

/** Painel: protocolos com o risco de neutropenia febril e as avaliações válidas dos últimos 180 dias. */
export async function painel(db: Db) {
  const { rows: protocolos } = await db.query(`SELECT id, code, name, fn_risk FROM therapy_protocols ORDER BY code`);
  const { rows } = await db.query(
    `${SQL} WHERE g.invalidated_at IS NULL AND g.assessed_on > ${HOJE_SQL} - 180
      ORDER BY (g.indicated AND g.decided_at IS NULL) DESC, g.assessed_on DESC, g.recorded_at DESC LIMIT 300`);
  const lista = rows.map(view);
  return {
    protocolos: protocolos.map((t: any) => ({ id: t.id as string, codigo: t.code as string, nome: t.name as string, risco_nf: t.fn_risk as string | null })),
    contagem: { avaliacoes: lista.length, indicadas: lista.filter((a) => a.indicada).length, sem_decisao: lista.filter((a) => a.alertas.length).length,
      prescritas: lista.filter((a) => a.decisao?.decisao === 'prescrita').length },
    avaliacoes: lista,
  };
}

/** Alertas para a prescrição de QT (uma consulta). */
export async function alertasPrescricao(db: Db, patientId: string, protocoloId: string) {
  const { rows: [x] } = await db.query(
    `SELECT t.code, t.fn_risk, g.code AS avaliacao, g.indicated, g.decision, g.agent
       FROM therapy_protocols t LEFT JOIN LATERAL (SELECT * FROM gcsf_assessments g WHERE g.patient_id = $1 AND g.protocol_id = t.id AND g.invalidated_at IS NULL
         AND g.assessed_on > ${HOJE_SQL} - 180 ORDER BY g.assessed_on DESC, g.recorded_at DESC LIMIT 1) g ON true
      WHERE t.id = $2`, [patientId, protocoloId]);
  if (!x) return [];
  if (!x.avaliacao) return x.fn_risk === 'alto' || x.fn_risk === 'intermediario'
    ? [`Protocolo ${x.code} com risco ${x.fn_risk} de neutropenia febril: avaliar a profilaxia primária com G-CSF`] : [];
  if (x.indicated && !x.decision) return [`G-CSF indicado (${x.avaliacao}): registrar a decisão sobre a profilaxia primária`];
  if (x.decision === 'prescrita') return [`Profilaxia primária com G-CSF (${x.avaliacao}): ${AGENTES[x.agent as keyof typeof AGENTES]}`];
  return [];
}
