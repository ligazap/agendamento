/**
 * Atendimentos sem desfecho e falta automática (ADR-709).
 *  - Falta automática: passou o dia do atendimento (no fuso do hospital), ele continua agendado ou confirmado e não há sinal
 *    de que o paciente veio. Vira falta pela regra de sempre (taxa, estoque, leito, mensagem). O que é de antes de a regra
 *    ser ligada no hospital, ou de mais de 3 dias atrás, vira falta sem mensagem e sem taxa. A mensagem sai das 8h às 20h.
 *  - Quem deixou algum sinal (senha, evolução, sinais vitais, documento…) ou está "em atendimento" não vira falta: fica na
 *    lista de atendimentos sem desfecho, para a equipe marcar realizado ou falta, um a um ou em lote.
 *  - Correção: a falta marcada pelo sistema numa consulta ou exame pode virar realizado, com motivo; a taxa pendente fica isenta.
 *  - A rotina roda em segundo plano, disparada pelas requisições do hospital (uma vez a cada 10 minutos): as regras da falta
 *    estão na API, não no banco, e a API gratuita não fica ligada sozinha de madrugada.
 */
import { z } from 'zod';
import { withTenantTx, type Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';
import { changeStatus } from './appointments.js';
import { desfazer } from './remarcacaoTela.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const DIAS_AVISO = 3, DIAS_CORRECAO = 60, MOTIVO = 'Passou o dia do atendimento e o paciente não compareceu';
/** Só para o teste de ponta a ponta, que mantém consultas passadas em aberto de propósito. */
export const regraFaltaAutomatica = { ligada: process.env.FALTA_AUTOMATICA !== 'desligada' };

export const configSchema = z.object({ ligada: z.boolean(), avisar: z.boolean() }).strict();
export const loteSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(50).transform((a) => [...new Set(a)]),
  desfecho: z.enum(['realizado', 'falta']),
  motivo: z.string().trim().min(5).max(300),
}).strict();
export const corrigirSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

/** O sinal de que o paciente veio, ou null. `a` é o agendamento e $2 é o fuso do hospital. */
const SINAL_SQL = `CASE
  WHEN a.status = 'em_atendimento' THEN 'atendimento iniciado'
  WHEN EXISTS (SELECT 1 FROM queue_tickets x WHERE x.appointment_id = a.id AND x.status <> 'cancelado') THEN 'senha de chegada'
  WHEN EXISTS (SELECT 1 FROM clinical_notes x WHERE x.patient_id = a.patient_id AND (x.appointment_id = a.id
        OR (x.appointment_id IS NULL AND (x.signed_at AT TIME ZONE $2)::date = (a.start_at AT TIME ZONE $2)::date))) THEN 'evolução no prontuário'
  WHEN EXISTS (SELECT 1 FROM vital_signs x WHERE x.appointment_id = a.id) THEN 'sinais vitais'
  WHEN EXISTS (SELECT 1 FROM telehealth_sessions x WHERE x.appointment_id = a.id AND x.patient_joined_at IS NOT NULL) THEN 'entrou na teleconsulta'
  WHEN EXISTS (SELECT 1 FROM drug_administrations x WHERE x.appointment_id = a.id) THEN 'medicação administrada'
  WHEN EXISTS (SELECT 1 FROM surgeries x WHERE x.appointment_id = a.id AND x.map_status IN ('em_sala', 'rpa', 'finalizado')) THEN 'passou pela sala cirúrgica'
  WHEN EXISTS (SELECT 1 FROM bed_reservations x WHERE x.appointment_id = a.id AND x.status = 'ocupado') THEN 'leito ocupado'
  WHEN EXISTS (SELECT 1 FROM radiotherapy_timeouts x WHERE x.appointment_id = a.id) THEN 'sessão de radioterapia conferida'
  WHEN EXISTS (SELECT 1 FROM exam_reports x WHERE x.appointment_id = a.id) OR EXISTS (SELECT 1 FROM exam_doses x WHERE x.appointment_id = a.id) THEN 'exame registrado'
  WHEN EXISTS (SELECT 1 FROM medical_documents x WHERE x.appointment_id = a.id AND x.cancelled_at IS NULL)
    OR EXISTS (SELECT 1 FROM outpatient_prescriptions x WHERE x.appointment_id = a.id AND x.cancelled_at IS NULL)
    OR EXISTS (SELECT 1 FROM medical_reports x WHERE x.appointment_id = a.id AND x.cancelled_at IS NULL)
    OR EXISTS (SELECT 1 FROM referral_letters x WHERE x.appointment_id = a.id AND x.cancelled_at IS NULL)
    OR EXISTS (SELECT 1 FROM exam_requests x WHERE x.appointment_id = a.id AND x.cancelled_at IS NULL) THEN 'documento médico emitido'
  WHEN EXISTS (SELECT 1 FROM appointment_checkouts x WHERE x.appointment_id = a.id) THEN 'saída registrada'
  WHEN EXISTS (SELECT 1 FROM contingency_entries x WHERE x.appointment_id = a.id AND x.outcome = 'realizado') THEN 'atendido em papel'
  WHEN EXISTS (SELECT 1 FROM appointments x WHERE x.id = a.rescheduled_from AND x.cancel_reason LIKE 'Falta desfeita%') THEN 'falta desfeita pela equipe'
END`;
/** Em aberto com o dia já encerrado: $1 = hoje (data local), $2 = fuso. O índice parcial cobre as três situações. */
const ABERTOS = `a.status IN ('agendado', 'confirmado', 'em_atendimento') AND a.end_at <= ($1::date)::timestamp AT TIME ZONE $2`;

export async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT * FROM auto_no_show_settings`);
  return { ligada: (c?.enabled ?? true) as boolean, avisar: (c?.notify ?? true) as boolean, desde: (c?.active_from ?? null) as string | null,
    alterada: c ? { em: c.updated_at as Date, por: c.updated_by as string } : null };
}
export async function configurar(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const antes = await config(db), hoje = diaIso(new Date(), ctx.timezone);
  // religar vale de hoje em diante: o que ficou para trás com a regra desligada não gera mensagem nem taxa
  const desde = b.ligada && !antes.ligada ? hoje : antes.desde;
  await db.query(
    `INSERT INTO auto_no_show_settings (tenant_id, enabled, notify, active_from, updated_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (tenant_id) DO UPDATE SET enabled = $2, notify = $3, active_from = $4, updated_by = $5, updated_at = now()`,
    [ctx.tenantId, b.ligada, b.avisar, desde, ator(ctx)]);
  await audit(db, ctx, { entity: 'auto_no_show_settings', entityId: ctx.tenantId, action: 'configuracao', diff: { antes: { ligada: antes.ligada, avisar: antes.avisar }, depois: b } });
  return config(db);
}

// ---------------------------------------------------------------- falta automática

/** Marca um agendamento, conferindo de novo com ele travado. Devolve se marcou. */
async function marcarFalta(db: Db, ctx: Ctx, id: string): Promise<boolean> {
  const c = await config(db);
  if (!c.ligada) return false;
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows: [t] } = await db.query(`SELECT a.id FROM appointments a WHERE a.id = $3 AND ${ABERTOS} FOR UPDATE SKIP LOCKED`, [hoje, ctx.timezone, id]);
  if (!t) return false;
  const { rows: [a] } = await db.query(
    `SELECT a.status::text AS status, (a.start_at AT TIME ZONE $2)::date AS dia, ($1::date - (a.start_at AT TIME ZONE $2)::date) AS dias, ${SINAL_SQL} AS sinal,
            (SELECT f.status::text FROM financial_records f WHERE f.appointment_id = a.id) AS financeiro
       FROM appointments a WHERE a.id = $3`, [hoje, ctx.timezone, id]);
  if (a.sinal) return false;
  const antiga = (c.desde !== null && a.dia < c.desde) || a.dias > DIAS_AVISO, avisa = c.avisar && !antiga;
  await changeStatus(db, ctx, id, { status: 'faltou', motivo: MOTIVO }, { semAviso: !avisa, semTaxa: antiga });
  await db.query(`INSERT INTO auto_no_shows (tenant_id, appointment_id, previous_status, previous_billing, notified) VALUES ($1,$2,$3,$4,$5)`,
    [ctx.tenantId, id, a.status, a.financeiro ?? null, avisa]);
  // ninguém recebe "sentimos a sua falta" de madrugada
  if (avisa) await db.query(
    `UPDATE webhook_outbox SET next_attempt_at = greatest(next_attempt_at, CASE WHEN x.l::time < '08:00' THEN (x.l::date + time '08:00') AT TIME ZONE $2
              WHEN x.l::time >= '20:00' THEN (x.l::date + 1 + time '08:00') AT TIME ZONE $2 ELSE now() END)
       FROM (SELECT now() AT TIME ZONE $2 AS l) x
      WHERE event_type = 'appointment.no_show' AND status = 'pendente' AND payload->>'id' = $1`, [id, ctx.timezone]);
  return true;
}

/** O sistema age em nome do hospital: quem fez a requisição que disparou a rotina não é o autor da falta. */
const comoSistema = (ctx: Ctx): Ctx => ({ ...ctx, actorType: 'api_key', actorId: 'falta-automatica', actorName: 'Falta automática', role: 'admin', origin: 'recepcao', isBot: false,
  sessionId: undefined, email: undefined, ip: '' });

/** Marca as faltas do hospital, cada uma na sua transação: um erro não segura as outras. */
export async function processar(ctx: Ctx) {
  if (!regraFaltaAutomatica.ligada) return { faltas: 0, erros: 0 };
  const sys = comoSistema(ctx), hoje = diaIso(new Date(), ctx.timezone);
  const ids = await withTenantTx(ctx.tenantId, async (db) => {
    if (!(await config(db)).ligada) return [];
    const { rows } = await db.query(
      `SELECT a.id FROM (SELECT a.* FROM appointments a WHERE ${ABERTOS} AND a.status <> 'em_atendimento') a WHERE ${SINAL_SQL} IS NULL ORDER BY a.start_at DESC LIMIT 200`, [hoje, ctx.timezone]);
    return rows.map((r: any) => r.id as string);
  }, 'falta-automatica');
  let faltas = 0, erros = 0;
  for (const id of ids) {
    try { if (await withTenantTx(ctx.tenantId, (db) => marcarFalta(db, sys, id), 'falta-automatica')) faltas++; }
    catch (e: any) { erros++; console.error('[falta automática]', id, e?.code ?? '', e?.message ?? e); }
  }
  if (faltas) console.log(`[falta automática] ${faltas} falta(s) marcada(s)`);
  return { faltas, erros };
}

const INTERVALO = 10 * 60_000, ultima = new Map<string, number>();
/** Chamado a cada requisição do hospital; quase sempre não faz nada. */
export function emSegundoPlano(ctx: Ctx) {
  if (!regraFaltaAutomatica.ligada || Date.now() - (ultima.get(ctx.tenantId) ?? 0) < INTERVALO) return;
  ultima.set(ctx.tenantId, Date.now());
  processar(ctx).catch((e) => console.error('[falta automática]', e?.message ?? e));
}

// ---------------------------------------------------------------- lista, lote e correção

/** Para o Meu dia: em aberto de dias passados; o destaque é o que passou de 7 dias. $1 = fuso. */
export const CONTAGEM_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE a.end_at < now() - interval '7 days')::int AS extra FROM appointments a
  WHERE a.status IN ('agendado', 'confirmado', 'em_atendimento') AND a.end_at <= ((now() AT TIME ZONE $1)::date)::timestamp AT TIME ZONE $1`;

const COLS = `a.id, a.protocol, a.start_at, a.status::text AS status, a.type::text AS tipo, p.name AS paciente, p.medical_record, pr.name AS servico, pf.id AS medico_id, pf.name AS medico,
  ($1::date - (a.start_at AT TIME ZONE $2)::date) AS dias`;
const DE = `JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id`;
const item = (a: any) => ({ id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date, dias: a.dias as number, situacao: a.status as string, tipo: a.tipo as string,
  paciente: { nome: a.paciente as string, prontuario: a.medical_record as string }, servico: a.servico as string,
  medico: a.medico_id ? { id: a.medico_id as string, nome: a.medico as string } : null });

export async function listar(db: Db, ctx: Ctx) {
  const p = [diaIso(new Date(), ctx.timezone), ctx.timezone];
  const { rows } = await db.query(`SELECT ${COLS}, ${SINAL_SQL} AS sinal FROM appointments a ${DE} WHERE ${ABERTOS} ORDER BY a.start_at DESC LIMIT 500`, p);
  const { rows: faltas } = await db.query(
    `SELECT ${COLS}, x.marked_at, x.notified, x.corrected_at, x.corrected_by, x.correction_note,
            EXISTS (SELECT 1 FROM appointments n WHERE n.rescheduled_from = a.id) AS reagendado
       FROM auto_no_shows x JOIN appointments a ON a.id = x.appointment_id ${DE}
      WHERE x.marked_at > now() - interval '30 days' ORDER BY x.marked_at DESC, a.start_at DESC LIMIT 200`, p);
  const itens = rows.map((a: any) => ({ ...item(a), sinal: a.sinal as string | null }));
  return {
    config: await config(db), dias_aviso: DIAS_AVISO, itens,
    resumo: { total: itens.length, em_atendimento: itens.filter((i) => i.situacao === 'em_atendimento').length, com_sinal: itens.filter((i) => i.sinal && i.situacao !== 'em_atendimento').length,
      mais_de_7_dias: itens.filter((i) => i.dias > 7).length },
    faltas_automaticas: faltas.map((a: any) => ({ ...item(a), marcada_em: a.marked_at as Date, avisado: a.notified as boolean,
      pode_corrigir: a.status === 'faltou' && !a.corrected_at && !a.reagendado && a.dias <= DIAS_CORRECAO && ['consulta', 'exame'].includes(a.tipo),
      reagendado: a.reagendado as boolean, correcao: a.corrected_at ? { em: a.corrected_at as Date, por: a.corrected_by as string, motivo: a.correction_note as string } : null })),
  };
}

/** Realizado de um dia passado: o fim do atendimento é o do horário marcado, não a hora em que a equipe acertou a lista. */
async function realizar(db: Db, ctx: Ctx, id: string, motivo: string, dias: number) {
  await db.query(`UPDATE appointments SET finished_at = greatest(end_at, started_at) WHERE id = $1 AND finished_at IS NULL`, [id]);
  await changeStatus(db, ctx, id, { status: 'realizado', motivo }, { semAviso: dias > DIAS_AVISO });
}

export async function lote(db: Db, ctx: Ctx, b: z.infer<typeof loteSchema>) {
  const { rows } = await db.query(
    `SELECT ${COLS} FROM appointments a ${DE} WHERE a.id = ANY($3::uuid[]) ORDER BY a.id FOR UPDATE OF a`, [diaIso(new Date(), ctx.timezone), ctx.timezone, b.ids]);
  const itens: { id: string; protocolo: string | null; paciente: string | null; ok: boolean; erro?: { codigo: string; mensagem: string } }[] = [];
  for (const a of rows) {
    await db.query('SAVEPOINT sem_desfecho');
    try {
      if (a.dias < 1) throw new AppError(422, 'DIA_NAO_ENCERRADO', 'O dia deste atendimento ainda não acabou: marque pela agenda');
      if (!['agendado', 'confirmado', 'em_atendimento'].includes(a.status)) throw new AppError(409, 'JA_TEM_DESFECHO', 'Este atendimento já tem desfecho');
      if (b.desfecho === 'realizado') await realizar(db, ctx, a.id, b.motivo, a.dias);
      else {
        if (a.status === 'em_atendimento') await desfazer(db, ctx, a.id, { motivo: b.motivo }, { outroDia: true });   // o check-in foi engano
        await changeStatus(db, ctx, a.id, { status: 'faltou', motivo: b.motivo }, { semAviso: a.dias > DIAS_AVISO });
      }
      await db.query('RELEASE SAVEPOINT sem_desfecho');
      itens.push({ id: a.id, protocolo: a.protocol, paciente: a.paciente, ok: true });
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      await db.query('ROLLBACK TO SAVEPOINT sem_desfecho');
      itens.push({ id: a.id, protocolo: a.protocol, paciente: a.paciente, ok: false, erro: { codigo: e.code, mensagem: e.message } });
    }
  }
  for (const id of b.ids) if (!rows.some((a: any) => a.id === id)) itens.push({ id, protocolo: null, paciente: null, ok: false, erro: { codigo: 'NAO_ENCONTRADO', mensagem: 'Agendamento não encontrado' } });
  return { desfecho: b.desfecho, feitos: itens.filter((i) => i.ok).length, falhas: itens.filter((i) => !i.ok).length, itens };
}

/** O paciente veio: a falta marcada pelo sistema vira realizado. */
export async function corrigir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof corrigirSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.status::text AS status, a.type::text AS tipo, ($1::date - (a.start_at AT TIME ZONE $2)::date) AS dias FROM appointments a WHERE a.id = $3 FOR UPDATE`,
    [diaIso(new Date(), ctx.timezone), ctx.timezone, id]);
  if (!a) throw notFound('Agendamento');
  const { rows: [x] } = await db.query(`SELECT * FROM auto_no_shows WHERE appointment_id = $1 FOR UPDATE`, [id]);
  if (!x) throw new AppError(422, 'FALTA_MANUAL', 'Só a falta marcada pelo sistema é corrigida aqui');
  if (x.corrected_at || a.status !== 'faltou') throw new AppError(409, 'JA_CORRIGIDA', 'Esta falta já foi corrigida');
  if (!['consulta', 'exame'].includes(a.tipo)) throw new AppError(422, 'TIPO_NAO_CORRIGIVEL', 'Cirurgia e infusão liberam estoque, leito e poltrona: marque de novo pela tela do módulo');
  if (a.dias > DIAS_CORRECAO) throw new AppError(422, 'FALTA_ANTIGA', `Só dá para corrigir a falta de até ${DIAS_CORRECAO} dias`);
  const { rows: [n] } = await db.query(`SELECT protocol FROM appointments WHERE rescheduled_from = $1 LIMIT 1`, [id]);
  if (n) throw new AppError(409, 'JA_REAGENDADO', `A falta já foi reagendada (${n.protocol})`);
  await db.query('SAVEPOINT volta');
  try { await db.query(`UPDATE appointments SET status = $2::appointment_status, version = version + 1 WHERE id = $1`, [id, x.previous_status]); } catch (e: any) {
    if (e?.code !== '23P01') throw e;
    await db.query('ROLLBACK TO SAVEPOINT volta');
    throw new AppError(409, 'HORARIO_OCUPADO', 'Há outro atendimento sem desfecho no mesmo horário: resolva o outro antes');
  }
  if (x.previous_billing) await db.query(`UPDATE financial_records SET status = $2::financial_status WHERE appointment_id = $1 AND status = 'cancelado'`, [id, x.previous_billing]);
  const { rowCount: estoque } = await db.query(`SELECT 1 FROM inventory_reservations WHERE appointment_id = $1 AND status = 'estornada'`, [id]);
  const { rowCount: taxa } = await db.query(`UPDATE appointment_fees SET status = 'isenta', waive_reason = $2, closed_by = $3 WHERE appointment_id = $1 AND status = 'pendente'`,
    [id, `Falta corrigida: ${b.motivo}`.slice(0, 300), ator(ctx)]);
  await realizar(db, ctx, id, `Falta corrigida: ${b.motivo}`.slice(0, 300), DIAS_AVISO + 1);
  await db.query(`UPDATE auto_no_shows SET corrected_at = now(), corrected_by = $2, correction_note = $3 WHERE id = $1`, [x.id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'appointment', entityId: id, action: 'falta_corrigida', oldStatus: 'faltou', newStatus: 'realizado', reason: b.motivo, diff: { taxa_isenta: !!taxa, conferir_estoque: !!estoque } });
  return { id, protocolo: a.protocol as string, status: 'realizado', taxa_isenta: !!taxa, conferir_estoque: !!estoque };
}
