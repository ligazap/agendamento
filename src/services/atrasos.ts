/**
 * Atraso do profissional (ADR-150).
 *  - A recepção registra o atraso do profissional no dia, em minutos, com o motivo. O último registro do dia vale;
 *    zero encerra o atraso. O registro não muda.
 *  - Os pacientes do profissional ainda não atendidos no dia (agendado ou confirmado, horário a partir de 1 hora atrás)
 *    recebem o aviso pelo WhatsApp (evento appointment.delayed) com a nova previsão.
 *  - O painel do dia mostra, por profissional, o atraso atual, a previsão de cada paciente e a espera na recepção
 *    (da chegada, pela senha do painel de chamada, até a primeira chamada).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { getAppointment, webhookData } from './appointments.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const hm = (d: Date, tz: string) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });

export const atrasoSchema = z.object({
  profissional_id: z.string().uuid(),
  atraso_minutos: z.number().int().min(0).max(240),
  motivo: z.string().trim().min(3).max(200).optional(),
  avisar: z.boolean().default(true),
}).strict().refine((b) => b.atraso_minutos === 0 || !!b.motivo, { message: 'informe o motivo do atraso', path: ['motivo'] });
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

const ultimo = async (db: Db, profId: string, dia: string) =>
  (await db.query(`SELECT * FROM schedule_delays WHERE professional_id = $1 AND day = $2 ORDER BY created_at DESC LIMIT 1`, [profId, dia])).rows[0] ?? null;

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof atrasoSchema>) {
  const { rows: [pf] } = await db.query(`SELECT id, name FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pf) throw notFound('Profissional');
  const dia = hojeDe(ctx);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`atraso:${pf.id}:${dia}`]);
  const ant = await ultimo(db, pf.id, dia);
  if ((ant?.delay_minutes ?? 0) === b.atraso_minutos)
    throw new AppError(409, 'SEM_MUDANCA', b.atraso_minutos ? `O atraso registrado já é de ${b.atraso_minutos} min` : 'Não há atraso registrado hoje');
  const { rows: alvo } = await db.query(
    `SELECT a.id, a.start_at, p.phone_whatsapp FROM appointments a JOIN patients p ON p.id = a.patient_id
      WHERE a.professional_id = $1 AND a.status IN ('agendado','confirmado') AND (a.start_at AT TIME ZONE $3)::date = $2
        AND a.start_at >= now() - interval '1 hour' ORDER BY a.start_at`, [pf.id, dia, ctx.timezone]);
  let avisados = 0;
  if (b.avisar) for (const a of alvo) {
    if (!a.phone_whatsapp) continue;
    const ap = await getAppointment(db, ctx, a.id);
    const prev = new Date(new Date(a.start_at).getTime() + b.atraso_minutos * 60_000);
    const nome = String(ap.paciente.nome).split(' ')[0];
    await enqueue(db, ctx.tenantId, 'appointment.delayed', webhookData(ap, {
      atraso: { minutos: b.atraso_minutos, motivo: b.motivo ?? null, previsao: prev.toISOString(), previsao_local: hm(prev, ctx.timezone) },
      mensagem_whatsapp: [`⏱️ *${ctx.tenantName}*`, b.atraso_minutos
        ? `Olá, ${nome}! O atendimento de ${pf.name} está com cerca de *${b.atraso_minutos} min* de atraso. Seu horário das ${hm(a.start_at, ctx.timezone)} tem nova previsão para as *${hm(prev, ctx.timezone)}*.`
        : `Olá, ${nome}! O atendimento de ${pf.name} voltou ao horário normal. Mantenha seu horário das ${hm(a.start_at, ctx.timezone)}.`,
        'Se não puder esperar, responda esta mensagem.'].join('\n'),
    }));
    avisados++;
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO schedule_delays (tenant_id, professional_id, day, delay_minutes, reason, notified, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, created_at`,
    [ctx.tenantId, pf.id, dia, b.atraso_minutos, b.motivo ?? null, avisados, ator(ctx)]);
  await audit(db, ctx, { entity: 'schedule_delay', entityId: r.id, action: b.atraso_minutos ? 'atraso' : 'normalizado', reason: b.motivo,
                         diff: { profissional: pf.name, de: ant?.delay_minutes ?? 0, para: b.atraso_minutos, pacientes: alvo.length, avisados } });
  return { id: r.id as string, profissional: { id: pf.id as string, nome: pf.name as string }, dia, atraso_minutos: b.atraso_minutos,
    anterior_minutos: ant?.delay_minutes ?? 0, pacientes_afetados: alvo.length, avisados, sem_whatsapp: alvo.filter((a: any) => !a.phone_whatsapp).length };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? hojeDe(ctx);
  const { rows: ags } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status, a.professional_id, pf.name AS profissional, p.name AS paciente, p.medical_record,
            t.code AS senha, t.status AS senha_status, t.arrived_at, t.first_called_at
       FROM appointments a JOIN professionals pf ON pf.id = a.professional_id JOIN patients p ON p.id = a.patient_id
       LEFT JOIN LATERAL (SELECT * FROM queue_tickets q WHERE q.appointment_id = a.id AND q.status <> 'cancelado' ORDER BY q.arrived_at DESC LIMIT 1) t ON true
      WHERE (a.start_at AT TIME ZONE $2)::date = $1 AND a.status IN ('agendado','confirmado','em_atendimento','realizado','faltou')
      ORDER BY pf.name, a.start_at`, [dia, ctx.timezone]);
  const { rows: regs } = await db.query(
    `SELECT d.*, pf.name AS profissional FROM schedule_delays d JOIN professionals pf ON pf.id = d.professional_id WHERE d.day = $1 ORDER BY d.created_at`, [dia]);
  const profs = new Map<string, { id: string; nome: string }>();
  for (const x of [...ags, ...regs]) profs.set(x.professional_id, { id: x.professional_id, nome: x.profissional });
  const agora = Date.now();
  const espera = (x: any) => x.arrived_at ? Math.round(((x.first_called_at ? new Date(x.first_called_at).getTime() : agora) - new Date(x.arrived_at).getTime()) / 60_000) : null;
  const lista = [...profs.values()].sort((a, b) => a.nome.localeCompare(b.nome)).map((pf) => {
    const hist = regs.filter((r: any) => r.professional_id === pf.id);
    const atual = hist.length ? hist[hist.length - 1].delay_minutes as number : 0;
    const pacientes = ags.filter((a: any) => a.professional_id === pf.id).map((a: any) => {
      const pend = ['agendado', 'confirmado'].includes(a.status);
      return { id: a.id as string, protocolo: a.protocol as string, horario: a.start_at as Date, status: a.status as string,
        paciente: { nome: a.paciente as string, prontuario: a.medical_record as string },
        previsao: pend && atual ? new Date(new Date(a.start_at).getTime() + atual * 60_000) : null,
        senha: a.senha ? { codigo: a.senha as string, status: a.senha_status as string, chegada: a.arrived_at as Date, espera_minutos: espera(a), aguardando: !a.first_called_at } : null };
    });
    return { profissional: pf, atraso_minutos: atual,
      registros: hist.map((r: any) => ({ id: r.id, minutos: r.delay_minutes, motivo: r.reason, avisados: r.notified, em: r.created_at, por: r.created_by })),
      pacientes, aguardando: pacientes.filter((p) => p.senha?.aguardando).length };
  });
  const esperas = ags.map(espera).filter((x: number | null): x is number => x !== null);
  const atrasados = lista.filter((l) => l.atraso_minutos > 0);
  return { dia, profissionais: lista, contagem: {
    profissionais: lista.length, com_atraso: atrasados.length,
    atraso_medio: atrasados.length ? Math.round(atrasados.reduce((n, l) => n + l.atraso_minutos, 0) / atrasados.length) : 0,
    aguardando_na_recepcao: lista.reduce((n, l) => n + l.aguardando, 0),
    espera_media_minutos: esperas.length ? Math.round(esperas.reduce((n, x) => n + x, 0) / esperas.length) : null } };
}
