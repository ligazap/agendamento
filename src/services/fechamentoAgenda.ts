/**
 * Fechamento da agenda do dia (ADR-609) e pronto para chamar (ADR-610).
 *  - Fechamento: a recepção revisa os agendamentos do dia que passaram da hora sem chegada (agendado ou confirmado) e
 *    marca as faltas de uma vez. Quem tem senha no dia (chegou) não é marcado. Cada falta segue a regra de sempre (taxa
 *    de falta, fila de espera avisada e a mensagem do WhatsApp que oferece remarcar). Um fechamento por dia.
 *  - Pronto para chamar: na fila do dia, cada senha que ainda vai ser chamada mostra o que trava o atendimento (guia
 *    aguardando ou negada, carteirinha vencida, documento obrigatório, débito, preparo não confirmado e termo para
 *    assinar). A chamada não é bloqueada: a resposta traz as pendências para a recepção resolver.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';
import { changeStatus } from './appointments.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const uuid = z.string().uuid();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');

// ------------------------------------------------------------------ fechamento da agenda do dia (ADR-609)
export const fechamentoQuerySchema = z.object({ dia: dia.optional() });
export const fecharSchema = z.object({ dia, manter_ids: z.array(uuid).max(300).default([]), obs: z.string().trim().min(3).max(300).optional() }).strict();

async function pendentesDoDia(db: Db, ctx: Ctx, d: string) {
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.end_at, a.status::text AS status, a.type::text AS tipo, p.name AS paciente, p.medical_record,
            p.phone_whatsapp IS NOT NULL AS tem_whatsapp, pr.name AS servico, pf.name AS medico,
            EXISTS (SELECT 1 FROM queue_tickets q WHERE q.appointment_id = a.id AND q.status <> 'cancelado') AS com_senha,
            a.end_at > now() AS ainda_nao
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN professionals pf ON pf.id = a.professional_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status::text IN ('agendado','confirmado')
      ORDER BY a.start_at LIMIT 500`, [d, ctx.timezone]);
  return rows;
}
const itemView = (a: any) => ({ id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date, situacao: a.status as string, tipo: a.tipo as string,
  paciente: { nome: a.paciente as string, prontuario: a.medical_record as string, whatsapp: a.tem_whatsapp as boolean },
  servico: a.servico as string, medico: (a.medico ?? null) as string | null, com_senha: a.com_senha as boolean });

export async function fechamento(db: Db, ctx: Ctx, q: z.infer<typeof fechamentoQuerySchema>) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const d = q.dia ?? hoje;
  if (d > hoje) throw new AppError(422, 'DIA_FUTURO', 'O fechamento é de hoje ou de um dia que já passou');
  const rows = await pendentesDoDia(db, ctx, d);
  const { rows: [f] } = await db.query(`SELECT * FROM agenda_closures WHERE day = $1`, [d]);
  const { rows: [ab] } = await db.query(
    `SELECT count(*)::int AS n FROM appointments WHERE (start_at AT TIME ZONE $2)::date = $1::date AND status = 'em_atendimento'`, [d, ctx.timezone]);
  const passaram = rows.filter((a: any) => !a.ainda_nao);
  return {
    dia: d, hoje: d === hoje,
    fechamento: f ? { em: f.closed_at as Date, por: f.closed_by as string, faltas: (f.no_show_ids as string[]).length, mantidos: (f.kept_ids as string[]).length, obs: f.note as string | null } : null,
    sem_chegada: passaram.filter((a: any) => !a.com_senha).map(itemView),
    com_senha: passaram.filter((a: any) => a.com_senha).map(itemView),
    ainda_por_vir: rows.filter((a: any) => a.ainda_nao).length,
    em_atendimento_aberto: ab.n as number,
  };
}

export async function fechar(db: Db, ctx: Ctx, b: z.infer<typeof fecharSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone);
  if (b.dia > hoje) throw new AppError(422, 'DIA_FUTURO', 'O fechamento é de hoje ou de um dia que já passou');
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('agenda-close:' || $1::text))`, [b.dia]);
  if ((await db.query(`SELECT 1 FROM agenda_closures WHERE day = $1`, [b.dia])).rowCount) throw new AppError(409, 'DIA_FECHADO', 'A agenda deste dia já foi fechada');
  const rows = (await pendentesDoDia(db, ctx, b.dia)).filter((a: any) => !a.ainda_nao);
  const manter = new Set(b.manter_ids);
  const faltas: string[] = [], mantidos: string[] = [];
  for (const a of rows) {
    if (a.com_senha || manter.has(a.id)) { mantidos.push(a.id); continue; }
    await changeStatus(db, ctx, a.id, { status: 'faltou', motivo: 'Fechamento da agenda do dia' });
    faltas.push(a.id);
  }
  const { rows: [f] } = await db.query(
    `INSERT INTO agenda_closures (tenant_id, day, closed_by, no_show_ids, kept_ids, note) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.dia, ator(ctx), faltas, mantidos, b.obs ?? null]);
  await audit(db, ctx, { entity: 'agenda_closure', entityId: f.id, action: 'fechamento_agenda', diff: { dia: b.dia, faltas: faltas.length, mantidos: mantidos.length } });
  return { dia: b.dia, faltas: faltas.length, mantidos: mantidos.length, falta_ids: faltas };
}

// ------------------------------------------------------------------ pronto para chamar (ADR-610)
export const PENDENCIAS_CHAMADA = {
  guia_pendente: 'Guia aguardando autorização', guia_negada: 'Guia negada', carteirinha_vencida: 'Carteirinha vencida',
  documentos: 'Documento obrigatório não entregue', debito: 'Débito em aberto', preparo: 'Preparo não confirmado', termo: 'Termo para assinar',
} as const;
type Pend = { codigo: keyof typeof PENDENCIAS_CHAMADA; nome: string };

export async function pendenciasChamada(db: Db, ctx: Ctx, ids: string[]): Promise<Map<string, Pend[]>> {
  const out = new Map<string, Pend[]>();
  if (!ids.length) return out;
  const { rows } = await db.query(
    `SELECT a.id,
            f.status::text = 'pendente_autorizacao' AS guia_pendente, f.status::text = 'negado' AS guia_negada,
            (f.insurer_id IS NOT NULL AND p.card_valid_until IS NOT NULL AND p.card_valid_until < $2::date) AS carteirinha_vencida,
            EXISTS (SELECT 1 FROM procedure_required_docs rd WHERE rd.procedure_id = a.procedure_id AND rd.active AND rd.mandatory
                      AND NOT EXISTS (SELECT 1 FROM appointment_doc_checks c WHERE c.appointment_id = a.id AND c.doc_id = rd.id AND c.delivered)) AS documentos,
            EXISTS (SELECT 1 FROM financial_records ff JOIN appointments aa ON aa.id = ff.appointment_id
                     WHERE ff.patient_id = a.patient_id AND ff.status = 'particular_pendente' AND aa.status = 'realizado' AND ff.amount_expected > 0) AS debito,
            EXISTS (SELECT 1 FROM procedures pr JOIN prep_confirmation_rules r ON r.preparo_id = pr.preparo_id AND r.active
                      LEFT JOIN prep_confirmations c ON c.appointment_id = a.id
                     WHERE pr.id = a.procedure_id AND coalesce(c.answer, '') <> 'confirmado') AS preparo,
            EXISTS (SELECT 1 FROM signature_requests s WHERE s.status = 'pendente' AND s.expires_at > now()
                      AND (s.appointment_id = a.id OR (s.appointment_id IS NULL AND s.patient_id = a.patient_id))) AS termo
       FROM appointments a JOIN patients p ON p.id = a.patient_id LEFT JOIN financial_records f ON f.appointment_id = a.id
      WHERE a.id = ANY($1::uuid[])`, [ids, diaIso(new Date(), ctx.timezone)]);
  const chaves = Object.keys(PENDENCIAS_CHAMADA) as (keyof typeof PENDENCIAS_CHAMADA)[];
  for (const r of rows) out.set(r.id, chaves.filter((k) => r[k]).map((k) => ({ codigo: k, nome: PENDENCIAS_CHAMADA[k] })));
  return out;
}

/** Acrescenta as pendências às senhas que ainda vão ser chamadas (aguardando, chamada ou ausente). */
export async function comPendencias<T extends { situacao: string; agendamento: { id: string } }>(db: Db, ctx: Ctx, senhas: T[]) {
  const vivas = senhas.filter((s) => ['aguardando', 'chamado', 'ausente'].includes(s.situacao));
  const m = await pendenciasChamada(db, ctx, [...new Set(vivas.map((s) => s.agendamento.id))]);
  return senhas.map((s) => ({ ...s, pendencias: vivas.includes(s) ? m.get(s.agendamento.id) ?? [] : [] }));
}
