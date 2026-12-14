/**
 * Agendamento em família (ADR-198).
 *  - Busca: blocos de N horários seguidos (2 a 6) do mesmo profissional no mesmo dia, com até 10 min entre um e outro,
 *    para o mesmo procedimento.
 *  - Marcação: um agendamento por paciente, na ordem dos horários, numa transação só (tudo ou nada; valem as regras de
 *    cada agendamento e as do canal). Sem um aviso por agendamento: um aviso único (appointment.family_booked) para
 *    quem responde pelo grupo (o contato informado ou o primeiro paciente), com todos os horários e o preparo.
 *  - O bot informa o telefone de quem fala com ele (o paciente ou o responsável, ADR-166) e o CPF de cada paciente.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { normalizePhone } from '../lib/format.js';
import { audit } from './audit.js';
import { createAppointment, createAppointmentSchema, patientRefSchema } from './appointments.js';
import { getAvailability } from './availability.js';
import { enqueue } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const isoDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const buscaSchema = z.object({
  tipo: z.enum(['consulta', 'exame']).default('consulta'),
  procedimento_id: z.string().min(1),
  quantidade: z.coerce.number().int().min(2).max(6),
  data_inicio: isoDia,
  data_fim: isoDia,
  profissional_id: z.string().uuid().optional(),
  periodo: z.enum(['manha', 'tarde', 'qualquer']).optional(),
}).refine((q) => q.data_fim >= q.data_inicio && (Date.parse(q.data_fim) - Date.parse(q.data_inicio)) / 86_400_000 <= 31,
  { message: 'período de até 31 dias', path: ['data_fim'] });
export const marcarSchema = z.object({
  slot_tokens: z.array(z.string().min(20)).min(2).max(6),
  pacientes: z.array(patientRefSchema).min(2).max(6),
  contato: z.object({ nome: z.string().trim().min(2).max(120).optional(), telefone: z.string().trim().min(10).max(30) }).optional(),
  aceita_particular: z.boolean().default(false),
}).strict().refine((b) => b.slot_tokens.length === b.pacientes.length, { message: 'um horário por paciente', path: ['pacientes'] });
export const listaSchema = z.object({ dias: z.coerce.number().int().min(1).max(90).default(30) });

const GAP_MIN = 10;
const diaLocal = (iso: string, tz: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: tz });
const hora = (iso: string | Date, tz: string) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });

export async function buscar(db: Db, ctx: Ctx, q: z.infer<typeof buscaSchema>) {
  const r = await getAvailability(db, ctx, { tipo: q.tipo, procedimento_id: q.procedimento_id, data_inicio: q.data_inicio, data_fim: q.data_fim,
    profissional_id: q.profissional_id, periodo: q.periodo, limite: 100, max_por_dia: 50, preferencias: 'ignorar' });
  const res = r.resultados[0];
  if (!res) throw new AppError(404, 'PROCEDIMENTO_NAO_ENCONTRADO', 'Procedimento não encontrado');
  const grupos = new Map<string, typeof res.slots>();
  for (const s of res.slots) {
    const k = `${s.profissional?.id ?? '-'}|${diaLocal(s.inicio, ctx.timezone)}`;
    grupos.set(k, [...(grupos.get(k) ?? []), s]);
  }
  const blocos: any[] = [];
  for (const lista of grupos.values()) {
    const ord = [...lista].sort((a, b) => +new Date(a.inicio) - +new Date(b.inicio));
    // a grade pode andar em passos menores que a duração: cada horário seguinte começa quando o anterior termina (até 10 min depois)
    let livreApos = 0;
    for (let i = 0; i < ord.length && blocos.length < 30; i++) {
      if (+new Date(ord[i].inicio) < livreApos) continue;   // os blocos de um mesmo dia não se sobrepõem
      const bl = [ord[i]];
      for (let j = i + 1; j < ord.length && bl.length < q.quantidade; j++) {
        const fimAnt = +new Date(bl[bl.length - 1].fim), ini = +new Date(ord[j].inicio);
        if (ini >= fimAnt && ini - fimAnt <= GAP_MIN * 60_000) bl.push(ord[j]);
        else if (ini - fimAnt > GAP_MIN * 60_000) break;
      }
      if (bl.length === q.quantidade) {
        blocos.push({ dia: diaLocal(bl[0].inicio, ctx.timezone), profissional: bl[0].profissional, inicio: bl[0].inicio,
          fim: bl[bl.length - 1].fim, horarios: bl.map((s) => ({ inicio: s.inicio, slot_token: s.slot_token, sala: s.local.sala })) });
        livreApos = +new Date(bl[bl.length - 1].fim);
      }
    }
  }
  blocos.sort((a, b) => +new Date(a.inicio) - +new Date(b.inicio));
  return { procedimento: res.procedimento, quantidade: q.quantidade, bloqueios: res.bloqueios, blocos: blocos.slice(0, 10) };
}

export async function marcar(db: Db, ctx: Ctx, b: z.infer<typeof marcarSchema>) {
  if (ctx.isBot && !b.contato?.telefone) throw new AppError(422, 'TELEFONE_OBRIGATORIO', 'Informe contato.telefone (quem fala com o bot)');
  const ags: any[] = [];
  for (let i = 0; i < b.slot_tokens.length; i++) {
    // no bot, cada paciente é achado pelo telefone de quem fala (o próprio ou o responsável) e pelo CPF
    const paciente = ctx.isBot ? { ...b.pacientes[i], telefone: b.pacientes[i].telefone ?? b.contato!.telefone } : b.pacientes[i];
    ags.push(await createAppointment(db, ctx, createAppointmentSchema.parse({ slot_token: b.slot_tokens[i], paciente, aceita_particular: b.aceita_particular,
      observacoes: 'Agendamento em família' }), { silent: true }));
  }
  const ids = ags.map((a) => a.id as string);
  const { rows: pac } = await db.query(
    `SELECT a.id, p.name, p.phone_whatsapp, p.medical_record FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ANY($1::uuid[])`, [ids]);
  if (new Set(pac.map((p: any) => p.medical_record)).size !== pac.length) throw new AppError(422, 'PACIENTE_REPETIDO', 'Cada horário é de um paciente diferente');
  const primeiro = pac.find((p: any) => p.id === ids[0]);
  const contato = { nome: b.contato?.nome ?? primeiro?.name ?? null, telefone: b.contato?.telefone ? normalizePhone(b.contato.telefone) : primeiro?.phone_whatsapp ?? null };
  const { rows: [fb] } = await db.query(
    `INSERT INTO family_bookings (tenant_id, appointment_ids, contact_name, contact_phone, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at`,
    [ctx.tenantId, ids, contato.nome, contato.telefone, ator(ctx)]);
  const tz = ctx.timezone;
  const linhas = ags.map((a) => `• ${String(a.paciente?.nome ?? '').split(' ')[0]}: ${hora(a.inicio, tz)} — ${a.procedimento?.nome}${a.preparo?.titulo ? ` (preparo: ${a.preparo.titulo})` : ''}`);
  const dia = new Date(ags[0].inicio).toLocaleDateString('pt-BR', { timeZone: tz });
  if (contato.telefone)
    await enqueue(db, ctx.tenantId, 'appointment.family_booked', {
      grupo_id: fb.id, contato,
      agendamentos: ags.map((a) => ({ id: a.id, protocolo: a.protocolo, paciente: a.paciente?.nome, inicio: a.inicio, procedimento: a.procedimento?.nome,
        profissional: a.profissional?.nome ?? null, local: a.local?.sala ?? null, preparo: a.preparo?.titulo ?? null })),
      mensagem_whatsapp: [`👨‍👩‍👧 *Agendamentos da família — ${ctx.tenantName}*`, `Olá${contato.nome ? `, ${String(contato.nome).split(' ')[0]}` : ''}! Ficou tudo marcado para ${dia}${ags[0].profissional?.nome ? `, com ${ags[0].profissional.nome}` : ''}:`,
        ...linhas, '', 'Chegue 15 minutos antes do primeiro horário. Para confirmar, responda *1*.'].join('\n'),
    });
  await audit(db, ctx, { entity: 'family_booking', entityId: fb.id, action: 'inclusao', diff: { agendamentos: ags.map((a) => a.protocolo) } });
  return { id: fb.id as string, contato, aviso_enviado: !!contato.telefone, agendamentos: ags };
}

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `SELECT f.*, (SELECT json_agg(json_build_object('id', a.id, 'protocolo', a.protocol, 'inicio', a.start_at, 'status', a.status,
                                                    'paciente', p.name, 'procedimento', pr.name) ORDER BY a.start_at)
                    FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
                   WHERE a.id = ANY(f.appointment_ids)) AS ags
       FROM family_bookings f WHERE f.created_at >= now() - make_interval(days => $1) ORDER BY f.created_at DESC LIMIT 200`, [q.dias]);
  return { grupos: rows.map((r: any) => ({ id: r.id, contato: { nome: r.contact_name, telefone: r.contact_phone }, criado: { em: r.created_at, por: r.created_by },
    agendamentos: r.ags ?? [] })) };
}
