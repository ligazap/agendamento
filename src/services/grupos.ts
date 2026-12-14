/**
 * Atendimento em grupo (ADR-149).
 *  - Sessão coletiva (educação pré-quimioterapia, grupo de apoio, reabilitação) com profissional, sala opcional,
 *    horário e capacidade. A sessão reserva o profissional e a sala por um bloqueio na agenda (schedule_blocks):
 *    a busca de horários, o bot e o encaixe deixam de oferecer o período.
 *  - Inscrição até a capacidade; depois, lista de espera da turma, promovida por ordem de chegada quando alguém sai.
 *  - Presença por participante depois do início; quem não foi marcado presente fica com falta.
 *  - Cancelar a sessão libera a agenda e avisa os inscritos e a espera pelo WhatsApp (evento group_session.notice).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const addD = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const ATIVOS = ['agendado', 'confirmado', 'em_atendimento'];

export const TIPOS = { educacao: 'Educação em saúde', apoio: 'Grupo de apoio', reabilitacao: 'Reabilitação', outro: 'Outro' } as const;
export const sessaoSchema = z.object({
  titulo: z.string().trim().min(3).max(120),
  tipo: z.enum(Object.keys(TIPOS) as [keyof typeof TIPOS, ...(keyof typeof TIPOS)[]]),
  profissional_id: z.string().uuid(),
  sala_id: z.string().uuid().optional(),
  data, hora_inicio: hora, hora_fim: hora,
  capacidade: z.number().int().min(2).max(50),
  observacoes: z.string().trim().max(500).optional(),
}).strict().refine((b) => b.hora_inicio < b.hora_fim, { message: 'a hora final deve vir depois da inicial', path: ['hora_fim'] });
export const inscricaoSchema = z.object({ prontuario: z.string().trim().min(1).max(40) }).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const saidaSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const presencaSchema = z.object({ presentes: z.array(z.string().uuid()).max(50) }).strict();
export const listaSchema = z.object({ de: data.optional(), ate: data.optional() });
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `grp_${ano}`]);
  return `GRP-${ano}-${String(c.value).padStart(6, '0')}`;
}

const SQL = `SELECT s.*, pf.name AS profissional, r.name AS sala,
       (SELECT count(*) FROM group_enrollments e WHERE e.session_id = s.id AND e.status IN ('inscrito','presente','faltou'))::int AS inscritos,
       (SELECT count(*) FROM group_enrollments e WHERE e.session_id = s.id AND e.status = 'espera')::int AS espera,
       (SELECT count(*) FROM group_enrollments e WHERE e.session_id = s.id AND e.status = 'presente')::int AS presentes,
       (SELECT count(*) FROM group_enrollments e WHERE e.session_id = s.id AND e.status = 'faltou')::int AS faltas
  FROM group_sessions s JOIN professionals pf ON pf.id = s.professional_id LEFT JOIN rooms r ON r.id = s.room_id`;
const view = (s: any) => ({
  id: s.id as string, codigo: s.code as string, titulo: s.title as string, tipo: s.kind as string, tipo_nome: TIPOS[s.kind as keyof typeof TIPOS],
  profissional: { id: s.professional_id as string, nome: s.profissional as string }, sala: s.room_id ? { id: s.room_id as string, nome: s.sala as string } : null,
  inicio: s.start_at as Date, fim: s.end_at as Date, capacidade: s.capacity as number, observacoes: s.notes as string | null, status: s.status as string,
  inscritos: s.inscritos as number, espera: s.espera as number, vagas: Math.max(0, s.capacity - s.inscritos), presentes: s.presentes as number, faltas: s.faltas as number,
  criada: { em: s.created_at as Date, por: s.created_by as string },
  encerrada: s.closed_at ? { em: s.closed_at as Date, por: s.closed_by as string, motivo: s.cancel_reason as string | null } : null,
});

async function sessao(db: Db, id: string, lock = false) {
  if (lock) await db.query(`SELECT id FROM group_sessions WHERE id = $1 FOR UPDATE`, [id]);
  const { rows: [s] } = await db.query(`${SQL} WHERE s.id = $1`, [id]);
  if (!s) throw notFound('Sessão de grupo');
  return s;
}

export async function ver(db: Db, ctx: Ctx, id: string) {
  const s = await sessao(db, id);
  const { rows } = await db.query(
    `SELECT e.*, p.name AS paciente, p.medical_record FROM group_enrollments e JOIN patients p ON p.id = e.patient_id
      WHERE e.session_id = $1 ORDER BY CASE e.status WHEN 'espera' THEN 1 WHEN 'cancelado' THEN 2 ELSE 0 END, e.created_at`, [id]);
  let pos = 0;
  return { ...view(s), participantes: rows.map((e: any) => ({
    id: e.id as string, paciente: { id: e.patient_id as string, nome: e.paciente as string, prontuario: e.medical_record as string },
    status: e.status as string, posicao_espera: e.status === 'espera' ? ++pos : undefined,
    inscrito: { em: e.created_at as Date, por: e.created_by as string },
    atualizado: e.updated_at ? { em: e.updated_at as Date, por: e.updated_by as string, motivo: e.cancel_reason as string | null } : null })) };
}

/** Aviso pelo WhatsApp a um participante (inscrição, espera, vaga liberada ou cancelamento da sessão). */
async function avisar(db: Db, ctx: Ctx, s: any, patientId: string, tipo: 'inscricao' | 'espera' | 'vaga' | 'cancelamento', motivo?: string) {
  const { rows: [p] } = await db.query(`SELECT name, medical_record, phone_whatsapp FROM patients WHERE id = $1`, [patientId]);
  if (!p?.phone_whatsapp) return false;
  const quando = new Date(s.start_at).toLocaleString('pt-BR', { timeZone: ctx.timezone, weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const nome = String(p.name).split(' ')[0];
  const texto = {
    inscricao: `Sua inscrição está confirmada: *${s.title}*, ${quando}${s.sala ? `, ${s.sala}` : ''}.`,
    espera: `A turma *${s.title}* (${quando}) está completa. Você entrou na lista de espera e avisaremos se abrir vaga.`,
    vaga: `Abriu uma vaga e sua inscrição foi confirmada: *${s.title}*, ${quando}${s.sala ? `, ${s.sala}` : ''}.`,
    cancelamento: `A sessão *${s.title}* de ${quando} foi cancelada${motivo ? `: ${motivo}` : ''}. Entraremos em contato para a próxima turma.`,
  }[tipo];
  await enqueue(db, ctx.tenantId, 'group_session.notice', {
    tipo, paciente: { nome: p.name, telefone: p.phone_whatsapp, prontuario: p.medical_record },
    sessao: { codigo: s.code, titulo: s.title, inicio: s.start_at, fim: s.end_at, sala: s.sala ?? null, profissional: s.profissional },
    mensagem_whatsapp: [`👥 *${ctx.tenantName}*`, `Olá, ${nome}! ${texto}`].join('\n'),
  });
  return true;
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof sessaoSchema>) {
  const { rows: [pf] } = await db.query(`SELECT id FROM professionals WHERE id = $1 AND active`, [b.profissional_id]);
  if (!pf) throw notFound('Profissional');
  if (b.sala_id && !(await db.query(`SELECT 1 FROM rooms WHERE id = $1 AND active`, [b.sala_id])).rowCount) throw notFound('Sala');
  const { rows: [t] } = await db.query(
    `SELECT ($1::date + $2::time) AT TIME ZONE $4 AS ini, ($1::date + $3::time) AT TIME ZONE $4 AS fim`, [b.data, b.hora_inicio, b.hora_fim, ctx.timezone]);
  if (new Date(t.ini) <= new Date()) throw new AppError(422, 'DATA_PASSADA', 'A sessão precisa começar no futuro');
  const { rows: conf } = await db.query(
    `SELECT protocol FROM appointments WHERE status = ANY($4) AND tstzrange(start_at, end_at) && tstzrange($1, $2)
        AND (professional_id = $3 OR ($5::uuid IS NOT NULL AND room_id = $5)) ORDER BY start_at LIMIT 5`,
    [t.ini, t.fim, b.profissional_id, ATIVOS, b.sala_id ?? null]);
  if (conf.length) throw new AppError(409, 'CONFLITO_AGENDA', `O profissional ou a sala têm agendamentos no horário: ${conf.map((c: any) => c.protocol).join(', ')}`);
  const { rows: [bl] } = await db.query(
    `SELECT reason FROM schedule_blocks WHERE period && tstzrange($1, $2) AND (professional_id = $3 OR ($4::uuid IS NOT NULL AND room_id = $4)) LIMIT 1`,
    [t.ini, t.fim, b.profissional_id, b.sala_id ?? null]);
  if (bl) throw new AppError(409, 'BLOQUEIO_EXISTENTE', `Há um bloqueio de agenda no horário: ${bl.reason}`);
  const code = await codigo(db, ctx);
  const { rows: [blk] } = await db.query(
    `INSERT INTO schedule_blocks (tenant_id, professional_id, room_id, period, reason) VALUES ($1,$2,$3,tstzrange($4,$5),$6) RETURNING id`,
    [ctx.tenantId, b.profissional_id, b.sala_id ?? null, t.ini, t.fim, `Grupo ${code}: ${b.titulo}`.slice(0, 200)]);
  const { rows: [s] } = await db.query(
    `INSERT INTO group_sessions (tenant_id, code, title, kind, professional_id, room_id, start_at, end_at, capacity, notes, block_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, code, b.titulo, b.tipo, b.profissional_id, b.sala_id ?? null, t.ini, t.fim, b.capacidade, b.observacoes || null, blk.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'group_session', entityId: s.id, action: 'criacao', newStatus: 'agendada', diff: { codigo: code, ...b } });
  return ver(db, ctx, s.id);
}

export async function inscrever(db: Db, ctx: Ctx, id: string, b: z.infer<typeof inscricaoSchema>) {
  const s = await sessao(db, id, true);
  if (s.status !== 'agendada') throw new AppError(409, 'SESSAO_ENCERRADA', `A sessão ${s.code} está ${s.status}`);
  if (new Date(s.start_at) <= new Date()) throw new AppError(409, 'SESSAO_INICIADA', 'A sessão já começou');
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = $1`, [b.prontuario]);
  if (!p) throw notFound('Paciente');
  if ((await db.query(`SELECT 1 FROM group_enrollments WHERE session_id = $1 AND patient_id = $2 AND status <> 'cancelado'`, [id, p.id])).rowCount)
    throw new AppError(409, 'JA_INSCRITO', 'O paciente já está nesta sessão (inscrito ou na espera)');
  const status = s.inscritos < s.capacity ? 'inscrito' : 'espera';
  const { rows: [e] } = await db.query(
    `INSERT INTO group_enrollments (tenant_id, session_id, patient_id, status, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, id, p.id, status, ator(ctx)]);
  const avisado = await avisar(db, ctx, s, p.id, status === 'inscrito' ? 'inscricao' : 'espera');
  await audit(db, ctx, { entity: 'group_enrollment', entityId: e.id, action: 'inscricao', newStatus: status, diff: { sessao: s.code, prontuario: b.prontuario, avisado } });
  return { inscricao: { id: e.id as string, status }, avisado, sessao: await ver(db, ctx, id) };
}

export async function sair(db: Db, ctx: Ctx, enrollmentId: string, b: z.infer<typeof saidaSchema>) {
  const { rows: [e] } = await db.query(`SELECT * FROM group_enrollments WHERE id = $1 FOR UPDATE`, [enrollmentId]);
  if (!e) throw notFound('Inscrição');
  const s = await sessao(db, e.session_id, true);
  if (s.status !== 'agendada') throw new AppError(409, 'SESSAO_ENCERRADA', `A sessão ${s.code} está ${s.status}`);
  if (!['inscrito', 'espera'].includes(e.status)) throw new AppError(409, 'INSCRICAO_ENCERRADA', `A inscrição está ${e.status}`);
  await db.query(`UPDATE group_enrollments SET status = 'cancelado', cancel_reason = $2, updated_at = now(), updated_by = $3 WHERE id = $1`, [e.id, b.motivo, ator(ctx)]);
  let promovido: string | null = null;
  if (e.status === 'inscrito' && new Date(s.start_at) > new Date()) {
    const { rows: [w] } = await db.query(
      `SELECT id, patient_id FROM group_enrollments WHERE session_id = $1 AND status = 'espera' ORDER BY created_at LIMIT 1 FOR UPDATE`, [s.id]);
    if (w) {
      await db.query(`UPDATE group_enrollments SET status = 'inscrito', updated_at = now(), updated_by = $2 WHERE id = $1`, [w.id, ator(ctx)]);
      await avisar(db, ctx, s, w.patient_id, 'vaga');
      promovido = w.id;
    }
  }
  await audit(db, ctx, { entity: 'group_enrollment', entityId: e.id, action: 'saida', oldStatus: e.status, newStatus: 'cancelado', reason: b.motivo,
                         diff: { sessao: s.code, promovido_da_espera: promovido } });
  return { promovido_da_espera: promovido, sessao: await ver(db, ctx, s.id) };
}

export async function presenca(db: Db, ctx: Ctx, id: string, b: z.infer<typeof presencaSchema>) {
  const s = await sessao(db, id, true);
  if (s.status !== 'agendada') throw new AppError(409, 'SESSAO_ENCERRADA', `A sessão ${s.code} está ${s.status}`);
  if (new Date(s.start_at) > new Date()) throw new AppError(422, 'SESSAO_NAO_INICIADA', 'A presença é registrada depois do início da sessão');
  const { rows: ins } = await db.query(`SELECT id FROM group_enrollments WHERE session_id = $1 AND status = 'inscrito'`, [id]);
  const validos = new Set(ins.map((x: any) => x.id as string));
  const fora = b.presentes.filter((x) => !validos.has(x));
  if (fora.length) throw new AppError(422, 'INSCRICAO_INVALIDA', 'Marque presença só de inscritos desta sessão');
  const presentes = new Set(b.presentes);
  for (const x of validos)
    await db.query(`UPDATE group_enrollments SET status = $2, updated_at = now(), updated_by = $3 WHERE id = $1`, [x, presentes.has(x) ? 'presente' : 'faltou', ator(ctx)]);
  await db.query(`UPDATE group_enrollments SET status = 'cancelado', cancel_reason = 'Sessão realizada sem vaga', updated_at = now(), updated_by = $2
                   WHERE session_id = $1 AND status = 'espera'`, [id, ator(ctx)]);
  await db.query(`UPDATE group_sessions SET status = 'realizada', closed_at = now(), closed_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'group_session', entityId: id, action: 'presenca', oldStatus: 'agendada', newStatus: 'realizada',
                         diff: { sessao: s.code, presentes: presentes.size, faltas: validos.size - presentes.size } });
  return ver(db, ctx, id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const s = await sessao(db, id, true);
  if (s.status !== 'agendada') throw new AppError(409, 'SESSAO_ENCERRADA', `A sessão ${s.code} está ${s.status}`);
  const { rows: alvo } = await db.query(
    `UPDATE group_enrollments SET status = 'cancelado', cancel_reason = $2, updated_at = now(), updated_by = $3
      WHERE session_id = $1 AND status IN ('inscrito','espera') RETURNING patient_id`, [id, `Sessão cancelada: ${b.motivo}`.slice(0, 300), ator(ctx)]);
  await db.query(`UPDATE group_sessions SET status = 'cancelada', closed_at = now(), closed_by = $2, cancel_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await db.query(`UPDATE schedule_blocks SET period = 'empty', reason = left(reason || ' [sessão cancelada]', 500) WHERE id = $1`, [s.block_id]);
  let avisados = 0;
  if (new Date(s.start_at) > new Date()) for (const a of alvo) if (await avisar(db, ctx, s, a.patient_id, 'cancelamento', b.motivo)) avisados++;
  await audit(db, ctx, { entity: 'group_session', entityId: id, action: 'cancelamento', oldStatus: 'agendada', newStatus: 'cancelada', reason: b.motivo,
                         diff: { sessao: s.code, participantes: alvo.length, avisados } });
  return { ...(await ver(db, ctx, id)), avisados };
}

export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = $1`, [q.prontuario]);
  if (!p) throw notFound('Paciente');
  const { rows } = await db.query(
    `SELECT e.id AS inscricao_id, e.status AS inscricao, s.code, s.title, s.start_at, s.status FROM group_enrollments e JOIN group_sessions s ON s.id = e.session_id
      WHERE e.patient_id = $1 ORDER BY s.start_at DESC LIMIT 50`, [p.id]);
  return { paciente: { id: p.id, nome: p.name, prontuario: p.medical_record },
    inscricoes: rows.map((r: any) => ({ id: r.inscricao_id, status: r.inscricao, sessao: { codigo: r.code, titulo: r.title, inicio: r.start_at, status: r.status } })) };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const de = q.de ?? addD(hojeDe(ctx), -7), ate = q.ate ?? addD(hojeDe(ctx), 30);
  if (ate < de || Date.parse(ate) - Date.parse(de) > 120 * 86_400_000) throw new AppError(400, 'VALIDACAO', 'Período de até 120 dias, com o fim depois do início');
  const { rows } = await db.query(`${SQL} WHERE (s.start_at AT TIME ZONE $3)::date BETWEEN $1 AND $2 ORDER BY s.start_at`, [de, ate, ctx.timezone]);
  const sessoes = rows.map(view);
  const ativas = sessoes.filter((s) => s.status !== 'cancelada'), feitas = sessoes.filter((s) => s.status === 'realizada');
  const ofertadas = ativas.reduce((n, s) => n + s.capacidade, 0), inscritos = ativas.reduce((n, s) => n + s.inscritos, 0);
  const pres = feitas.reduce((n, s) => n + s.presentes, 0), marc = feitas.reduce((n, s) => n + s.presentes + s.faltas, 0);
  return { periodo: { de, ate }, sessoes, contagem: {
    sessoes: ativas.length, realizadas: feitas.length, canceladas: sessoes.length - ativas.length, vagas_ofertadas: ofertadas, inscritos,
    na_espera: ativas.reduce((n, s) => n + s.espera, 0), ocupacao_pct: ofertadas ? Math.round((inscritos / ofertadas) * 100) : null,
    presenca_pct: marc ? Math.round((pres / marc) * 100) : null } };
}
