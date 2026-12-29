/**
 * Aprazamento e checagem da medicação (ADR-327).
 *  - Prescrição de horário (farmácia, admin): paciente, medicamento, dose, via, intervalo (1, 2, 3, 4, 6, 8, 12 ou
 *    24 h), primeiro horário, duração em dias (até 30), quem prescreveu e se é de alta vigilância. Os horários saem do
 *    primeiro horário + múltiplos do intervalo. Suspensa (desativada) com o motivo; não muda.
 *    Alergia, interação e repetição são conferidas antes (ADR-675); o que foi justificado aparece no painel.
 *  - Checagem (equipe): cada horário uma vez (409 HORARIO_CHECADO), só um horário do aprazamento (422 HORARIO_INVALIDO)
 *    e no máximo 60 minutos antes (422 ANTECIPADO). Administrado ou não administrado (com o motivo). Alta vigilância
 *    administrada exige a dupla checagem por outro profissional (422 DUPLA_CHECAGEM). Só inserção.
 *    A leitura da pulseira e da etiqueta (ADR-701) vai junto; se o hospital a exige, sem ela só com o motivo.
 *  - Painel do dia: cada prescrição ativa com os horários do dia e a situação (administrado, não administrado,
 *    atrasado depois de 60 minutos, pendente).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import * as seg from './segurancaPrescricao.js';
import { exigirLeitura } from './beiraLeito.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const VIAS: Record<string, string> = { oral: 'VO', iv: 'IV', im: 'IM', sc: 'SC', sonda: 'Sonda', inalatoria: 'Inalatória', topica: 'Tópica', outra: 'Outra' };
export const TOLERANCIA_MIN = 60;

export const prescricaoSchema = z.object({ paciente_id: z.string().uuid(), medicamento: z.string().trim().min(2).max(120), dose: z.string().trim().min(1).max(60),
  via: z.enum(['oral', 'iv', 'im', 'sc', 'sonda', 'inalatoria', 'topica', 'outra']), intervalo_h: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(6), z.literal(8), z.literal(12), z.literal(24)]),
  primeiro_horario: z.string().datetime({ offset: true }), dias: z.number().int().min(1).max(30), alta_vigilancia: z.boolean().default(false),
  prescrito_por: z.string().trim().min(3).max(120), justificativa_alerta: seg.justificativaCampo }).strict();
export const suspensaoSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
/** Vai junto com a administração (ADR-701): a leitura que a autorizou ou por que não houve leitura. */
export const camposLeitura = { leitura_id: z.string().uuid().optional(), sem_leitura: z.string().trim().min(5).max(300).optional() };
export const checagemSchema = z.object({ horario: z.string().datetime({ offset: true }), administrado: z.boolean(), motivo: z.string().trim().min(3).max(300).optional(),
  segunda_checagem: z.string().trim().min(3).max(120).optional(), ...camposLeitura }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), paciente_id: z.string().uuid().optional() }).strict();

export function horarios(primeiro: Date, intervaloH: number, fim: Date, de?: Date, ate?: Date) {
  const out: Date[] = [];
  const passo = intervaloH * 3600000;
  let k = de && de > primeiro ? Math.ceil((de.getTime() - primeiro.getTime()) / passo) : 0;
  for (; ; k++) {
    const t = new Date(primeiro.getTime() + k * passo);
    if (t >= fim || (ate && t >= ate)) break;
    out.push(t);
  }
  return out;
}

export async function prescrever(db: Db, ctx: Ctx, b: z.infer<typeof prescricaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const ini = new Date(b.primeiro_horario);
  if (ini.getTime() < Date.now() - 24 * 3600000) throw new AppError(400, 'VALIDACAO', 'O primeiro horário não pode ser de mais de 24 horas atrás');
  const fim = new Date(ini.getTime() + b.dias * 86400000);
  const conferencia = await seg.exigir(db, ctx, b.paciente_id, 'enfermagem', [b.medicamento], b.justificativa_alerta);
  const { rows: [r] } = await db.query(
    `INSERT INTO med_orders (tenant_id, patient_id, drug, dose, route, interval_hours, first_at, ends_at, high_alert, prescriber, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.medicamento, b.dose, b.via, b.intervalo_h, ini.toISOString(), fim.toISOString(), b.alta_vigilancia, b.prescrito_por, ator(ctx)]);
  await audit(db, ctx, { entity: 'med_order', entityId: r.id, action: 'prescricao', diff: b });
  await seg.registrar(db, ctx, b.paciente_id, 'enfermagem', r.id, conferencia);
  return { id: r.id as string, ...b, alertas: conferencia.alertas.map((x) => x.texto), termina_em: fim.toISOString(), doses_previstas: horarios(ini, b.intervalo_h, fim).length };
}

export async function suspender(db: Db, ctx: Ctx, id: string, b: z.infer<typeof suspensaoSchema>) {
  const { rows: [o] } = await db.query(`SELECT id, active FROM med_orders WHERE id = $1 FOR UPDATE`, [id]);
  if (!o) throw notFound('Prescrição');
  if (!o.active) throw new AppError(409, 'PRESCRICAO_SUSPENSA', 'A prescrição já foi suspensa');
  await db.query(`UPDATE med_orders SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'med_order', entityId: id, action: 'suspensao', reason: b.motivo });
  return { id, ativa: false };
}

export async function checar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof checagemSchema>) {
  const { rows: [o] } = await db.query(`SELECT * FROM med_orders WHERE id = $1 FOR UPDATE`, [id]);
  if (!o) throw notFound('Prescrição');
  if (!o.active) throw new AppError(422, 'PRESCRICAO_SUSPENSA', 'Prescrição suspensa');
  const h = new Date(b.horario);
  const ini = new Date(o.first_at); const fim = new Date(o.ends_at);
  const passo = o.interval_hours * 3600000;
  if (h < ini || h >= fim || (h.getTime() - ini.getTime()) % passo !== 0) throw new AppError(422, 'HORARIO_INVALIDO', 'Horário fora do aprazamento desta prescrição');
  if (b.administrado && h.getTime() - Date.now() > TOLERANCIA_MIN * 60000) throw new AppError(422, 'ANTECIPADO', `Só se administra até ${TOLERANCIA_MIN} minutos antes do horário`);
  if (!b.administrado && !b.motivo) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'Informe o motivo da não administração');
  if (b.administrado && o.high_alert) {
    if (!b.segunda_checagem) throw new AppError(422, 'DUPLA_CHECAGEM', 'Medicamento de alta vigilância: informe quem fez a dupla checagem');
    if (b.segunda_checagem.toLowerCase() === ctx.actorName.toLowerCase()) throw new AppError(422, 'DUPLA_CHECAGEM', 'A dupla checagem é feita por outro profissional');
  }
  const { rows: [dup] } = await db.query(`SELECT id FROM med_administrations WHERE order_id = $1 AND scheduled_at = $2`, [id, h.toISOString()]);
  if (dup) throw new AppError(409, 'HORARIO_CHECADO', 'Este horário já foi checado', { id: dup.id });
  const lt = b.administrado ? await exigirLeitura(db, ctx, b, { order_id: id, scheduled_at: h.toISOString() }) : null;
  const { rows: [r] } = await db.query(
    `INSERT INTO med_administrations (tenant_id, order_id, scheduled_at, given, reason, second_checker, recorded_by, scan_id, no_scan_reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, recorded_at`,
    [ctx.tenantId, id, h.toISOString(), b.administrado, b.motivo ?? null, b.administrado ? b.segunda_checagem ?? null : null, ator(ctx), lt?.scan_id ?? null, lt?.motivo ?? null]);
  const atrasoMin = Math.round((new Date(r.recorded_at).getTime() - h.getTime()) / 60000);
  await audit(db, ctx, { entity: 'med_administration', entityId: r.id, action: b.administrado ? 'administrado' : 'nao_administrado', reason: b.motivo,
    diff: { prescricao: id, horario: h.toISOString(), atraso_min: atrasoMin, leitura: lt?.scan_id ?? undefined, sem_leitura: lt?.motivo ?? undefined } });
  return { id: r.id as string, prescricao_id: id, horario: h.toISOString(), administrado: b.administrado, com_leitura: !!lt?.scan_id, atraso_min: atrasoMin, atrasado: b.administrado && atrasoMin > TOLERANCIA_MIN };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows: [jan] } = await db.query(`SELECT ($1::date::timestamp AT TIME ZONE $2) AS ini, (($1::date + 1)::timestamp AT TIME ZONE $2) AS fim`, [dia, ctx.timezone]);
  const de = new Date(jan.ini); const ate = new Date(jan.fim);
  const { rows } = await db.query(
    `SELECT o.*, p.name AS paciente, v.alerts, v.justification FROM med_orders o JOIN patients p ON p.id = o.patient_id
       LEFT JOIN prescription_overrides v ON v.origin = 'enfermagem' AND v.record_id = o.id
      WHERE o.active AND o.first_at < $2 AND o.ends_at > $1 AND ($3::uuid IS NULL OR o.patient_id = $3) ORDER BY p.name, o.drug LIMIT 500`, [jan.ini, jan.fim, q.paciente_id ?? null]);
  const ids = rows.map((r: any) => r.id);
  const { rows: adm } = ids.length ? await db.query(`SELECT order_id, scheduled_at, given, reason, recorded_by, second_checker, scan_id FROM med_administrations WHERE order_id = ANY($1) AND scheduled_at >= $2 AND scheduled_at < $3`,
    [ids, jan.ini, jan.fim]) : { rows: [] as any[] };
  const mapa = new Map(adm.map((a: any) => [`${a.order_id}|${new Date(a.scheduled_at).toISOString()}`, a]));
  const agora = Date.now();
  const itens = rows.map((o: any) => {
    const hs = horarios(new Date(o.first_at), o.interval_hours, new Date(o.ends_at), de, ate).map((t) => {
      const a: any = mapa.get(`${o.id}|${t.toISOString()}`);
      const situacao = a ? (a.given ? 'administrado' : 'nao_administrado') : agora - t.getTime() > TOLERANCIA_MIN * 60000 ? 'atrasado' : 'pendente';
      return { horario: t.toISOString(), situacao, por: a?.recorded_by ?? null, motivo: a?.reason ?? null, dupla: a?.second_checker ?? null, com_leitura: !!a?.scan_id };
    });
    return { id: o.id, codigo: o.code, paciente_id: o.patient_id, paciente: o.paciente, medicamento: o.drug, dose: o.dose, via: o.route, via_nome: VIAS[o.route], intervalo_h: o.interval_hours,
      alta_vigilancia: o.high_alert, prescrito_por: o.prescriber, termina_em: o.ends_at, horarios: hs,
      alerta_justificado: o.alerts ? { alertas: o.alerts.map((a: { texto: string }) => a.texto), justificativa: o.justification } : null };
  });
  const todos = itens.flatMap((i) => i.horarios);
  return { data: dia, vias: VIAS, resumo: { prescricoes: itens.length, horarios: todos.length, administrados: todos.filter((h) => h.situacao === 'administrado').length,
    atrasados: todos.filter((h) => h.situacao === 'atrasado').length, nao_administrados: todos.filter((h) => h.situacao === 'nao_administrado').length }, itens };
}
