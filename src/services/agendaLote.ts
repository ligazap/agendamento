/**
 * Ações em lote na agenda (ADR-686) e replicação do agendamento em outros dias (ADR-687).
 *  - Lote: confirmar, registrar falta ou cancelar até 50 agendamentos. Cada item passa pela mesma regra da ação individual
 *    (prazo, taxa, estoque, fila de espera, mensagem ao paciente). O item que falha volta sozinho (savepoint), sem desfazer os outros.
 *  - Replicar: copia consulta ou exame para até 12 datas, com o mesmo profissional, serviço e convênio. A proposta traz o mesmo
 *    horário ou, sem ele, o livre mais perto no dia; nada é gravado antes de a recepção escolher.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { decodeSlot, encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { getProcedure } from './catalog.js';
import { findSlots } from './availability.js';
import { cancelAppointment, changeStatus, confirmAppointment, createAppointmentResumo, type Memo } from './appointments.js';

const unicos = <T,>(a: T[]) => [...new Set(a)];
export const loteSchema = z.object({
  acao: z.enum(['confirmar', 'falta', 'cancelar']),
  ids: z.array(z.string().uuid()).min(1).max(50).transform(unicos),
  motivo: z.string().trim().min(3).max(300).optional(), motivo_id: z.string().uuid().optional(),
}).strict().refine((b) => b.acao !== 'cancelar' || b.motivo || b.motivo_id, { message: 'informe o motivo do cancelamento', path: ['motivo'] });

/** Um item por vez: o erro de regra (AppError) desfaz só aquele item; erro inesperado derruba o lote inteiro. */
async function isolar<T>(db: Db, f: () => Promise<T>): Promise<{ ok: T } | { erro: { codigo: string; mensagem: string } }> {
  await db.query('SAVEPOINT item_agenda');
  try {
    const ok = await f();
    await db.query('RELEASE SAVEPOINT item_agenda');
    return { ok };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    await db.query('ROLLBACK TO SAVEPOINT item_agenda');
    return { erro: { codigo: e.code, mensagem: e.message } };
  }
}

export async function lote(db: Db, ctx: Ctx, b: z.infer<typeof loteSchema>) {
  // trava em ordem fixa: dois lotes com os mesmos agendamentos não esperam um pelo outro
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.type::text AS type, p.name AS paciente FROM appointments a JOIN patients p ON p.id = a.patient_id
      WHERE a.id = ANY($1::uuid[]) ORDER BY a.id FOR UPDATE OF a`, [b.ids]);
  const itens: { id: string; protocolo: string | null; paciente: string | null; ok: boolean; aviso?: string | null; erro?: { codigo: string; mensagem: string } }[] = [];
  const ordem = [...rows].sort((x: any, y: any) => +x.start_at - +y.start_at);
  for (const a of ordem) {
    const r = await isolar(db, async () => {
      if (b.acao === 'confirmar') { const x: any = await confirmAppointment(db, ctx, a.id, {}); return x.ja_confirmado ? 'já estava confirmado' : null; }
      if (b.acao === 'falta') {
        if (new Date(a.start_at) > new Date()) throw new AppError(422, 'FALTA_NO_FUTURO', 'O horário ainda não chegou');
        const x: any = await changeStatus(db, ctx, a.id, { status: 'faltou', motivo: b.motivo ?? 'Não compareceu' }); return x.taxa?.mensagem ?? null;
      }
      if (a.type === 'cirurgia') throw new AppError(422, 'CIRURGIA_PELO_MAPA', 'Cirurgia é cancelada uma a uma, com o mapa cirúrgico');
      const x: any = await cancelAppointment(db, ctx, a.id, { motivo: b.motivo, motivo_id: b.motivo_id } as any);
      return x.ja_cancelado ? 'já estava cancelado' : x.taxa?.mensagem ?? null;
    });
    itens.push({ id: a.id, protocolo: a.protocol, paciente: a.paciente, ...('ok' in r ? { ok: true, aviso: r.ok } : { ok: false, erro: r.erro }) });
  }
  for (const id of b.ids) if (!rows.some((a: any) => a.id === id)) itens.push({ id, protocolo: null, paciente: null, ok: false, erro: { codigo: 'NAO_ENCONTRADO', mensagem: 'Agendamento não encontrado' } });
  return { acao: b.acao, feitos: itens.filter((i) => i.ok).length, falhas: itens.filter((i) => !i.ok).length, itens };
}

// ---------------------------------------------------------------- replicar em outros dias (ADR-687)
const MAX = 12, HORIZONTE = 365;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'data inválida');
export const opcoesSchema = z.object({ dias: z.array(dia).min(1).max(MAX).transform((d) => unicos(d).sort()) }).strict();
export const replicarSchema = z.object({ slot_tokens: z.array(z.string().max(2000)).min(1).max(MAX).transform(unicos), avisar: z.boolean().default(true) }).strict();

async function origem(db: Db, id: string, travar = false) {
  const { rows: [a] } = await db.query(`SELECT * FROM appointments WHERE id = $1${travar ? ' FOR UPDATE' : ''}`, [id]);
  if (!a) throw new AppError(404, 'NAO_ENCONTRADO', 'Agendamento não encontrado');
  if (!['consulta', 'exame'].includes(a.type))
    throw new AppError(422, 'TIPO_NAO_REPLICAVEL', a.type === 'medicacao' ? 'Quimioterapia usa o plano de ciclos' : 'Só consulta e exame são replicados');
  if (['cancelado', 'reagendado'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_ENCERRADO', `Agendamento ${a.status}: escolha um que esteja valendo`);
  return a;
}
const minutos = (d: Date, tz: string) => { const [h, m] = d.toLocaleTimeString('sv-SE', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).split(':').map(Number); return h * 60 + m; };

export async function opcoes(db: Db, ctx: Ctx, id: string, b: z.infer<typeof opcoesSchema>) {
  const a = await origem(db, id), tz = ctx.timezone, agora = new Date();
  const hoje = agora.toLocaleDateString('en-CA', { timeZone: tz }), limite = new Date(Date.parse(`${hoje}T12:00:00Z`) + HORIZONTE * 86_400_000).toISOString().slice(0, 10);
  const fora = b.dias.find((d) => d < hoje || d > limite);
  if (fora) throw new AppError(422, 'DATA_INVALIDA', `${fora.split('-').reverse().join('/')}: use datas de hoje até um ano à frente`);
  const proc = await getProcedure(db, a.procedure_id), alvo = minutos(a.start_at, tz);
  const hora = (d: Date) => d.toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
  const dias = [];
  for (const d of b.dias) {
    const slots = await findSlots(db, { ...ctx, isBot: false }, { procedure: proc, protocol: null, professionalId: a.professional_id, from: d, to: d, patientId: a.patient_id, limit: 200, perDay: 200, minStart: agora });
    const s = slots.sort((x, y) => Math.abs(minutos(x.start_at, tz) - alvo) - Math.abs(minutos(y.start_at, tz) - alvo))[0];
    dias.push(s ? { dia: d, situacao: minutos(s.start_at, tz) === alvo ? 'mesmo_horario' : 'outro_horario', hora: hora(s.start_at), sala: s.room_name,
      slot_token: encodeSlot({ tn: ctx.tenantId, pc: proc.id, tp: null, s: s.start_at.toISOString(), e: s.end_at.toISOString(),
        pf: s.professional_id, rm: s.room_id, eq: s.equipment_id, ch: s.chair_id, bd: s.bed_id }) } : { dia: d, situacao: 'sem_vaga', hora: null, sala: null, slot_token: null });
  }
  return { agendamento: { id, protocolo: a.protocol as string, procedimento: proc.name, hora: hora(a.start_at) }, dias };
}

export async function replicar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof replicarSchema>) {
  const a = await origem(db, id, true);
  const tokens = b.slot_tokens.map((t) => ({ t, p: decodeSlot(t, ctx.tenantId) })).sort((x, y) => x.p.s.localeCompare(y.p.s));
  if (tokens.some(({ p }) => p.pc !== a.procedure_id || (a.professional_id && p.pf !== a.professional_id)))
    throw new AppError(422, 'HORARIO_DE_OUTRO_SERVICO', 'Os horários precisam ser do mesmo serviço e profissional');
  const { rows: [fin] } = await db.query(`SELECT insurer_id, plan_id, status::text AS status FROM financial_records WHERE appointment_id = $1`, [id]);
  const memo: Memo = new Map();
  const criados: { id: string; protocolo: string; inicio: string }[] = [], falhas: { inicio: string; erro: { codigo: string; mensagem: string } }[] = [];
  for (const { t, p } of tokens) {
    const r = await isolar(db, () => createAppointmentResumo(db, { ...ctx, isBot: false }, {
      slot_token: t, paciente: { id: a.patient_id }, subtipo: ['primeira_consulta', 'retorno', 'parecer'].includes(a.subtype) ? a.subtype : undefined,
      convenio_id: fin?.insurer_id ?? undefined, plano_id: fin?.plan_id ?? undefined, aceita_particular: fin?.status?.startsWith('particular') ?? false,
      observacoes: `Replicado de ${a.protocol}` } as any, { silent: !b.avisar, memo }));
    if ('ok' in r) criados.push(r.ok); else falhas.push({ inicio: p.s, erro: r.erro });
  }
  if (criados.length) await audit(db, ctx, { entity: 'appointment', entityId: id, action: 'replicacao', diff: { criados: criados.map((c) => c.protocolo), falhas: falhas.length, avisar: b.avisar } });
  return { criados, falhas };
}
