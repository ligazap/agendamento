/**
 * Ligação depois da quimioterapia (ADR-715).
 *  - Cada infusão realizada pede uma ligação da enfermagem entre 24 e 72 horas depois. A lista sai da agenda, nada é gerado antes.
 *  - Dias seguidos de infusão (D1, D2, D3) pedem uma ligação só, depois do último. Internado e falecido não entram.
 *  - Os sintomas ditos ao telefone viram um relato do diário (ADR-105): o sinal de alarme entra na mesma fila, com o mesmo prazo.
 *  - Passados 7 dias, a ligação sai da lista e conta como não feita.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { SINTOMAS, GRAUS, relatoSchema, relatarPelaEquipe } from './diarioSintomas.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { DE_HORAS: 24, ATE_HORAS: 72, SAI_DIAS: 7, TENTATIVAS: 3 } as const;
export const ORIENTACOES = { remedios: 'Está tomando os remédios para enjoo como foi orientado', liquidos: 'Está conseguindo beber líquidos', plantao: 'Sabe para onde ligar e quando ir ao pronto atendimento' } as const;
const nota = z.string().trim().min(2).max(1000);
export const registrarSchema = z.discriminatedUnion('resultado', [
  z.object({ resultado: z.literal('falou'), com: z.enum(['paciente', 'cuidador']), relato: relatoSchema, orientacoes: z.object({ remedios: z.boolean(), liquidos: z.boolean(), plantao: z.boolean() }).strict(), nota: nota.optional() }).strict(),
  z.object({ resultado: z.literal('nao_atendeu'), nota: nota.optional() }).strict(),
  z.object({ resultado: z.literal('sem_contato'), nota: nota.optional() }).strict(),
  z.object({ resultado: z.literal('dispensada'), nota }).strict(),
]);

/** Infusão realizada que pede ligação: é a última de uma sequência, o paciente está vivo e fora do hospital. */
const PEDE = `a.type = 'medicacao' AND a.status = 'realizado'
  AND NOT EXISTS (SELECT 1 FROM appointments n WHERE n.patient_id = a.patient_id AND n.type = 'medicacao' AND n.status IN ('realizado','em_atendimento') AND n.start_at > a.start_at AND n.start_at < a.end_at + interval '${REGRAS.ATE_HORAS} hours')
  AND NOT EXISTS (SELECT 1 FROM patient_deaths d WHERE d.patient_id = a.patient_id AND d.revoked_at IS NULL)`;
const INTERNADO = `EXISTS (SELECT 1 FROM bed_reservations br JOIN appointments i ON i.id = br.appointment_id WHERE br.status = 'ocupado' AND i.patient_id = a.patient_id AND i.id <> a.id)`;
const FECHADA = `EXISTS (SELECT 1 FROM chemo_calls c WHERE c.appointment_id = a.id AND c.result <> 'nao_atendeu')`;
const PENDENTE = `${PEDE} AND a.end_at > now() - interval '${REGRAS.SAI_DIAS} days' AND NOT ${INTERNADO} AND NOT ${FECHADA}`;

const SQL = `SELECT a.id, a.protocol, a.end_at, a.cycle_number, p.name, p.medical_record, p.phone_whatsapp, t.name AS protocolo,
    a.end_at + interval '${REGRAS.DE_HORAS} hours' AS de, a.end_at + interval '${REGRAS.ATE_HORAS} hours' AS ate,
    NOT EXISTS (SELECT 1 FROM appointments q WHERE q.patient_id = a.patient_id AND q.type = 'medicacao' AND q.status = 'realizado' AND q.start_at < a.start_at AND q.start_at > a.start_at - interval '180 days') AS primeira,
    (SELECT count(*)::int FROM chemo_calls c WHERE c.appointment_id = a.id AND c.result = 'nao_atendeu') AS tentativas,
    (SELECT max(c.created_at) FROM chemo_calls c WHERE c.appointment_id = a.id) AS ultima,
    (SELECT json_build_object('em', r.reported_at, 'severidade', r.severity, 'motivos', r.alarm_reasons, 'tratado', r.handled_at IS NOT NULL) FROM symptom_reports r WHERE r.patient_id = a.patient_id AND r.reported_at > a.start_at ORDER BY r.reported_at DESC LIMIT 1) AS relato
  FROM appointments a JOIN patients p ON p.id = a.patient_id LEFT JOIN therapy_protocols t ON t.id = a.therapy_protocol_id`;
const view = (a: any) => { const agora = Date.now(); return { id: a.id as string, atendimento: a.protocol as string, paciente: { nome: a.name as string, prontuario: a.medical_record as string, telefone: a.phone_whatsapp as string | null },
  protocolo: a.protocolo as string | null, ciclo: a.cycle_number as number | null, terminou: a.end_at as Date, ligar_de: a.de as Date, ligar_ate: a.ate as Date, primeira: a.primeira as boolean, tentativas: a.tentativas as number, ultima_tentativa: a.ultima as Date | null,
  situacao: (agora < +new Date(a.de) ? 'aguardar' : agora > +new Date(a.ate) ? 'atrasada' : 'ligar') as 'aguardar' | 'ligar' | 'atrasada',
  relato: a.relato as { em: string; severidade: string; motivos: string[]; tratado: boolean } | null }; };

export async function painel(db: Db) {
  const { rows } = await db.query(`${SQL} WHERE ${PENDENTE} ORDER BY a.end_at LIMIT 300`), l = rows.map(view), peso = { atrasada: 0, ligar: 1, aguardar: 2 };
  // quem começou o tratamento agora vem antes, dentro da mesma urgência
  l.sort((x, y) => peso[x.situacao] - peso[y.situacao] || Number(y.primeira) - Number(x.primeira) || +new Date(x.terminou) - +new Date(y.terminou));
  const { rows: [k] } = await db.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE c.result = 'falou')::int AS faladas, count(*) FILTER (WHERE c.result = 'falou' AND c.created_at <= x.ate)::int AS no_prazo,
      count(*) FILTER (WHERE c.result IS NULL)::int AS nao_feitas, count(*) FILTER (WHERE r.severity <> 'sem_alarme')::int AS com_alarme
    FROM (SELECT a.id, a.end_at + interval '${REGRAS.ATE_HORAS} hours' AS ate FROM appointments a WHERE ${PEDE} AND NOT ${INTERNADO} AND a.end_at BETWEEN now() - interval '37 days' AND now() - interval '${REGRAS.SAI_DIAS} days') x
    LEFT JOIN chemo_calls c ON c.appointment_id = x.id AND c.result <> 'nao_atendeu' LEFT JOIN symptom_reports r ON r.id = c.report_id WHERE c.result IS DISTINCT FROM 'dispensada'`);
  const { rows: h } = await db.query(`SELECT c.*, a.end_at, p.name, p.medical_record, r.severity, r.alarm_reasons, r.handled_at FROM chemo_calls c JOIN appointments a ON a.id = c.appointment_id JOIN patients p ON p.id = a.patient_id LEFT JOIN symptom_reports r ON r.id = c.report_id
    WHERE c.created_at > now() - interval '30 days' AND c.result <> 'nao_atendeu' ORDER BY c.created_at DESC LIMIT 100`);
  return { pendentes: l, resumo: { ligar: l.filter((x) => x.situacao === 'ligar').length, atrasadas: l.filter((x) => x.situacao === 'atrasada').length, aguardar: l.filter((x) => x.situacao === 'aguardar').length },
    // quem já fechou a janela dos 7 dias, nos 30 dias anteriores: a conta não muda mais
    mes: { total: k.total as number, faladas: k.faladas as number, no_prazo: k.no_prazo as number, nao_feitas: k.nao_feitas as number, com_alarme: k.com_alarme as number },
    feitas: h.map((c: any) => ({ id: c.id as string, em: c.created_at as Date, por: c.created_by as string, resultado: c.result as string, com: c.spoke_with as string | null, paciente: { nome: c.name as string, prontuario: c.medical_record as string }, infusao: c.end_at as Date,
      severidade: c.severity as string | null, motivos: (c.alarm_reasons ?? []) as string[], tratado: !!c.handled_at, faltou: c.guidance ? Object.entries(ORIENTACOES).filter(([o]) => c.guidance[o] === false).map(([, t]) => t) : [], nota: c.note as string | null })),
    formulario: { sintomas: SINTOMAS, graus: GRAUS, orientacoes: ORIENTACOES }, regras: REGRAS };
}

export async function registrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof registrarSchema>) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('lqm:' || $1::text))`, [id]);
  const { rows: [a] } = await db.query(`${SQL} WHERE a.id = $1`, [id]); if (!a) throw notFound('Atendimento');
  const { rows: [f] } = await db.query(`SELECT 1 FROM chemo_calls WHERE appointment_id = $1 AND result <> 'nao_atendeu'`, [id]);
  if (f) throw new AppError(409, 'JA_REGISTRADA', 'A ligação desta infusão já foi registrada');
  const { rows: [ok] } = await db.query(`SELECT 1 FROM appointments a WHERE a.id = $1 AND ${PEDE} AND a.end_at > now() - interval '${REGRAS.SAI_DIAS} days'`, [id]);
  if (!ok) throw new AppError(422, 'SEM_LIGACAO_PREVISTA', 'Esta infusão não pede ligação: não foi realizada, já passou de 7 dias ou há outra infusão depois dela');
  if (b.resultado === 'sem_contato' && a.tentativas < REGRAS.TENTATIVAS) throw new AppError(422, 'POUCAS_TENTATIVAS', `Tente pelo menos ${REGRAS.TENTATIVAS} vezes antes de desistir (${a.tentativas} até agora)`);
  const relato = b.resultado === 'falou' ? await relatarPelaEquipe(db, ctx, { ...b.relato, prontuario: a.medical_record }) : null;
  const { rows: [c] } = await db.query(`INSERT INTO chemo_calls (tenant_id, appointment_id, result, spoke_with, report_id, guidance, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, id, b.resultado, b.resultado === 'falou' ? b.com : null, relato?.id ?? null, b.resultado === 'falou' ? JSON.stringify(b.orientacoes) : null, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'chemo_call', entityId: c.id, action: b.resultado, diff: { atendimento: a.protocol, alarme: relato?.severidade ?? null } });
  return { id: c.id as string, resultado: b.resultado, tentativas: a.tentativas + (b.resultado === 'nao_atendeu' ? 1 : 0),
    relato: relato ? { id: relato.id, severidade: relato.severidade, motivos: relato.motivos, prazo: relato.alerta?.prazo ?? null } : null };
}
/** Meu dia: ligações na janela; o destaque é a que passou das 72 horas. */
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE a.end_at < now() - interval '${REGRAS.ATE_HORAS} hours')::int AS extra FROM appointments a
  WHERE ${PENDENTE} AND a.end_at <= now() - interval '${REGRAS.DE_HORAS} hours'`;
