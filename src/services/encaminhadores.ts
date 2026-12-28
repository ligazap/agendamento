/**
 * Médicos encaminhadores (ADR-694): quem encaminha pacientes de fora, quantos vieram por cada um e a carta de retorno.
 *  - O registro liga o paciente a quem encaminhou, na data. Se a origem do paciente (ADR-562) está vazia, passa a "Indicação médica".
 *  - A carta de retorno sai de um atendimento em andamento ou realizado depois do encaminhamento, em nome do médico do atendimento,
 *    que assina à mão. O CID só vai com a autorização do paciente. O texto não muda depois de emitido (hash e gatilho): para mudar,
 *    cancela e emite outra. O código confere em /verificar, sem o texto.
 *  - Não confundir com o encaminhamento emitido pelo hospital para fora (ADR-101, `encaminhamentos.ts`): aqui é o caminho de vinda.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { normalizePhone } from '../lib/format.js';
import { audit } from './audit.js';
import { ATIVOS, ESTILO_IMPRESSO, MEDICOS, abreviar, codigoVerificacao, diaIso, formatarVerificacao, somaDias } from './atestados.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const isoBR = (d: string) => d.split('-').reverse().join('/');
export const PRAZO_CARTA_DIAS = 90;
export const CONSELHOS = ['CRM', 'CRO', 'COREN', 'CRP', 'CREFITO', 'CRN', 'CRF', 'outro'] as const;
export const ENVIOS = { entregue_ao_paciente: 'Entregue ao paciente', e_mail: 'E-mail', correio: 'Correio', whatsapp: 'WhatsApp', outro: 'Outro' } as const;

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'data inválida');
const vazio = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (v === '' ? null : v), t.nullable().optional());
const motivo = z.string().trim().min(5).max(300);
const medicoBase = z.object({
  nome: z.string().trim().min(3, 'informe o nome completo').max(120),
  conselho: z.enum(CONSELHOS).default('CRM'),
  numero: z.string().trim().toUpperCase().regex(/^[0-9A-Z./-]{2,20}$/, 'número do conselho inválido'),
  uf: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'UF com 2 letras'),
  especialidade: vazio(z.string().trim().min(2).max(80)),
  clinica: vazio(z.string().trim().min(2).max(120)),
  cidade: vazio(z.string().trim().min(2).max(80)),
  telefone: vazio(z.string().transform(normalizePhone).refine((v) => /^\+\d{10,15}$/.test(v), 'telefone inválido (DDD + número)')),
  email: vazio(z.string().trim().email('e-mail inválido').max(160)),
  observacoes: vazio(z.string().trim().max(500)),
});
export const medicoCriarSchema = medicoBase.strict();
export const medicoEditarSchema = medicoBase.extend({ conselho: z.enum(CONSELHOS), ativo: z.boolean() }).partial().strict();
export const relatorioSchema = z.object({ de: dia.optional(), ate: dia.optional(), busca: z.string().trim().max(80).optional(), inativos: z.enum(['true', 'false']).optional() })
  .refine((q) => !q.de || !q.ate || q.de <= q.ate, { message: 'a data inicial vem antes da final', path: ['ate'] });
export const registrarSchema = z.object({ prontuario: z.string().trim().min(1).max(40), medico_id: z.string().uuid(), data: dia.optional(), motivo: vazio(z.string().trim().min(3).max(300)) }).strict();
export const encListaSchema = z.object({ medico_id: z.string().uuid().optional(), prontuario: z.string().trim().max(40).optional(), pendentes: z.enum(['true', 'false']).optional(), de: dia.optional(), ate: dia.optional() });
export const cancelarSchema = z.object({ motivo }).strict();
export const cartaSchema = z.object({
  protocolo: z.string().trim().min(3).max(40),
  avaliacao: z.string().trim().min(20, 'descreva a avaliação (20 letras ou mais)').max(3000),
  conduta: z.string().trim().min(10, 'descreva a conduta (10 letras ou mais)').max(2000),
  seguimento: vazio(z.string().trim().min(5).max(1000)),
  cid: vazio(z.string().trim().toUpperCase().regex(/^[A-Z]\d{2}(\.\d{1,2})?$/, 'CID-10 no formato A00 ou A00.0')),
  cid_autorizado: z.boolean().default(false),
}).strict();
export const envioSchema = z.object({ forma: z.enum(Object.keys(ENVIOS) as [keyof typeof ENVIOS]) }).strict();

// ------------------------------------------------------------------ cadastro e relatório

const registro = (r: any) => `${r.council === 'outro' ? 'Registro' : r.council}-${r.council_state} ${r.council_number}`;
const medView = (r: any) => ({ id: r.id as string, nome: r.name as string, conselho: r.council as string, numero: r.council_number as string, uf: r.council_state as string, registro: registro(r),
  especialidade: r.specialty as string | null, clinica: r.clinic as string | null, cidade: r.city as string | null, telefone: r.phone as string | null, email: r.email as string | null,
  observacoes: r.notes as string | null, ativo: r.active as boolean });
const COL = { nome: 'name', conselho: 'council', numero: 'council_number', uf: 'council_state', especialidade: 'specialty', clinica: 'clinic', cidade: 'city', telefone: 'phone', email: 'email', observacoes: 'notes', ativo: 'active' } as const;

async function gravando<T>(db: Db, f: () => Promise<T>, unica: AppError): Promise<T> {
  await db.query('SAVEPOINT enc');
  try { const r = await f(); await db.query('RELEASE SAVEPOINT enc'); return r; } catch (e: any) {
    await db.query('ROLLBACK TO SAVEPOINT enc');
    throw e?.code === '23505' ? unica : e;
  }
}
const medicoRepetido = () => new AppError(409, 'ENCAMINHADOR_JA_CADASTRADO', 'Já existe um encaminhador com este registro no conselho');

/** Pacientes por encaminhador no período (padrão: 12 meses): quantos vieram, quantos foram atendidos e quantos ainda sem carta. */
export async function relatorio(db: Db, ctx: Ctx, q: z.infer<typeof relatorioSchema>) {
  const { rows } = await db.query(
    `WITH per AS (SELECT coalesce($1::date, (now() AT TIME ZONE $3)::date - 364) AS de, coalesce($2::date, (now() AT TIME ZONE $3)::date) AS ate),
          e AS (SELECT r.id, r.physician_id, r.patient_id, r.referred_on,
                       EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = r.patient_id AND a.status = 'realizado' AND (a.start_at AT TIME ZONE $3)::date >= r.referred_on) AS atendido,
                       EXISTS (SELECT 1 FROM referral_letters l WHERE l.referral_id = r.id AND l.cancelled_at IS NULL) AS carta
                  FROM patient_referrals r, per WHERE r.cancelled_at IS NULL AND r.referred_on BETWEEN per.de AND per.ate)
     SELECT m.*, per.de::text, per.ate::text, count(e.id)::int AS enc, count(DISTINCT e.patient_id)::int AS pac, count(DISTINCT e.patient_id) FILTER (WHERE e.atendido)::int AS atendidos,
            count(e.id) FILTER (WHERE e.carta)::int AS cartas, count(e.id) FILTER (WHERE e.atendido AND NOT e.carta)::int AS sem_carta, max(e.referred_on)::text AS ultimo
       FROM referring_physicians m CROSS JOIN per LEFT JOIN e ON e.physician_id = m.id
      WHERE ($4 OR m.active) AND ($5 = '' OR position(lower($5) in lower(concat_ws(' ', m.name, m.council_number, m.specialty, m.clinic, m.city))) > 0)
      GROUP BY m.id, per.de, per.ate ORDER BY pac DESC, m.name LIMIT 500`,
    [q.de ?? null, q.ate ?? null, ctx.timezone, q.inativos === 'true', q.busca ?? '']);
  const soma = (k: string) => rows.reduce((s: number, r: any) => s + r[k], 0);
  return { de: rows[0]?.de ?? q.de ?? null, ate: rows[0]?.ate ?? q.ate ?? null, totais: { encaminhamentos: soma('enc'), cartas: soma('cartas'), sem_carta: soma('sem_carta') },
    medicos: rows.map((r: any) => ({ ...medView(r), encaminhamentos: r.enc as number, pacientes: r.pac as number, atendidos: r.atendidos as number, cartas: r.cartas as number,
      sem_carta: r.sem_carta as number, ultimo: r.ultimo as string | null })) };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof medicoCriarSchema>) {
  const r = await gravando(db, async () => (await db.query(
    `INSERT INTO referring_physicians (tenant_id, name, council, council_number, council_state, specialty, clinic, city, phone, email, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [ctx.tenantId, b.nome, b.conselho, b.numero, b.uf, b.especialidade ?? null, b.clinica ?? null, b.cidade ?? null, b.telefone ?? null, b.email ?? null, b.observacoes ?? null, ator(ctx)])).rows[0], medicoRepetido());
  await audit(db, ctx, { entity: 'referring_physician', entityId: r.id, action: 'cadastro', newStatus: 'ativo', diff: { nome: b.nome, registro: registro(r) } });
  return medView(r);
}
export async function editar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof medicoEditarSchema>) {
  const { rows: [antes] } = await db.query(`SELECT * FROM referring_physicians WHERE id = $1 FOR UPDATE`, [id]);
  if (!antes) throw notFound('Encaminhador');
  const mud = Object.entries(b).filter(([k, v]) => v !== undefined && v !== antes[COL[k as keyof typeof COL]]);
  if (!mud.length) return medView(antes);
  const r = await gravando(db, async () => (await db.query(
    `UPDATE referring_physicians SET ${mud.map(([k], i) => `${COL[k as keyof typeof COL]} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`, [id, ...mud.map(([, v]) => v)])).rows[0], medicoRepetido());
  await audit(db, ctx, { entity: 'referring_physician', entityId: id, action: 'alteracao', oldStatus: antes.active ? 'ativo' : 'inativo', newStatus: r.active ? 'ativo' : 'inativo',
    diff: Object.fromEntries(mud.map(([k, v]) => [k, { de: antes[COL[k as keyof typeof COL]], para: v }])) });
  return medView(r);
}

// ------------------------------------------------------------------ paciente encaminhado

const ENC_SQL = `SELECT r.*, p.name AS paciente, p.medical_record, m.name AS medico, m.council, m.council_number, m.council_state, m.specialty, m.phone, m.email,
    (SELECT json_agg(json_build_object('id', l.id, 'codigo', l.code, 'emitida_em', l.issued_at, 'cancelada', l.cancelled_at IS NOT NULL, 'enviada_em', l.sent_at, 'envio', l.sent_via) ORDER BY l.issued_at DESC)
       FROM referral_letters l WHERE l.referral_id = r.id) AS cartas,
    (SELECT json_agg(json_build_object('protocolo', a.protocol, 'data', to_char(a.start_at AT TIME ZONE $1, 'YYYY-MM-DD'), 'medico', pf.name) ORDER BY a.start_at DESC)
       FROM appointments a JOIN professionals pf ON pf.id = a.professional_id
      WHERE a.patient_id = r.patient_id AND a.status IN ('em_atendimento','realizado') AND (a.start_at AT TIME ZONE $1)::date >= r.referred_on
        AND a.start_at > now() - interval '${PRAZO_CARTA_DIAS} days' AND pf.kind IN (${MEDICOS.map((x) => `'${x}'`).join(',')})) AS atend
  FROM patient_referrals r JOIN patients_data p ON p.id = r.patient_id JOIN referring_physicians m ON m.id = r.physician_id`;
const encView = (r: any) => ({
  id: r.id as string, data: String(r.referred_on).slice(0, 10), motivo: r.reason as string | null, paciente: { id: r.patient_id as string, nome: r.paciente as string, prontuario: r.medical_record as string },
  medico: { id: r.physician_id as string, nome: r.medico as string, registro: registro(r), especialidade: r.specialty as string | null, telefone: r.phone as string | null, email: r.email as string | null },
  registrado_por: r.created_by as string, cancelado: r.cancelled_at ? { por: r.cancelled_by as string, motivo: r.cancel_reason as string } : null,
  cartas: (r.cartas ?? []) as { id: string; codigo: string; emitida_em: string; cancelada: boolean; enviada_em: string | null; envio: string | null }[],
  atendimentos: ((r.atend ?? []) as { protocolo: string; data: string; medico: string }[]).slice(0, 10),
});
async function verEnc(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`${ENC_SQL} WHERE r.id = $2`, [ctx.timezone, id]);
  if (!r) throw notFound('Encaminhamento');
  return encView(r);
}
export async function encaminhados(db: Db, ctx: Ctx, q: z.infer<typeof encListaSchema>) {
  const { rows } = await db.query(
    `SELECT * FROM (${ENC_SQL}) x WHERE x.cancelled_at IS NULL AND ($2::uuid IS NULL OR x.physician_id = $2) AND ($3 = '' OR upper(x.medical_record) = upper($3))
        AND ($4::date IS NULL OR x.referred_on >= $4) AND ($5::date IS NULL OR x.referred_on <= $5)
        AND (NOT $6 OR (x.atend IS NOT NULL AND NOT EXISTS (SELECT 1 FROM referral_letters l WHERE l.referral_id = x.id AND l.cancelled_at IS NULL)))
      ORDER BY x.referred_on DESC, x.created_at DESC LIMIT 300`,
    [ctx.timezone, q.medico_id ?? null, q.prontuario ?? '', q.de ?? null, q.ate ?? null, q.pendentes === 'true']);
  return { encaminhamentos: rows.map(encView) };
}
export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof registrarSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone), data = b.data ?? hoje;
  if (data > hoje) throw new AppError(422, 'DATA_FUTURA', 'A data do encaminhamento não pode ser futura');
  const { rows: [p] } = await db.query(`SELECT id, merged_into, origin FROM patients_data WHERE medical_record = upper($1) FOR UPDATE`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (p.merged_into) throw new AppError(409, 'PACIENTE_UNIFICADO', 'Este cadastro foi unificado em outro: use o cadastro certo');
  const { rows: [m] } = await db.query(`SELECT id, name, active FROM referring_physicians WHERE id = $1`, [b.medico_id]);
  if (!m) throw notFound('Encaminhador');
  if (!m.active) throw new AppError(422, 'ENCAMINHADOR_INATIVO', 'Este encaminhador está inativo');
  const r = await gravando(db, async () => (await db.query(
    `INSERT INTO patient_referrals (tenant_id, patient_id, physician_id, referred_on, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, p.id, m.id, data, b.motivo ?? null, ator(ctx)])).rows[0], new AppError(409, 'ENCAMINHAMENTO_REPETIDO', 'Este encaminhamento já está registrado nessa data'));
  if (!p.origin) await db.query(`UPDATE patients_data SET origin = 'indicacao_medica', origin_detail = left($2, 120) WHERE id = $1`, [p.id, m.name]);
  await audit(db, ctx, { entity: 'patient_referral', entityId: r.id, action: 'registro', newStatus: 'ativo', diff: { prontuario: b.prontuario.toUpperCase(), medico: m.name, data } });
  return verEnc(db, ctx, r.id);
}
export async function cancelarEnc(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  const { rows: [r] } = await db.query(`SELECT cancelled_at, EXISTS (SELECT 1 FROM referral_letters l WHERE l.referral_id = r.id AND l.cancelled_at IS NULL) AS carta FROM patient_referrals r WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Encaminhamento');
  if (r.cancelled_at) throw new AppError(409, 'JA_CANCELADO', 'O registro já foi cancelado');
  if (r.carta) throw new AppError(409, 'TEM_CARTA', 'Este encaminhamento tem carta de retorno válida: cancele a carta antes');
  await db.query(`UPDATE patient_referrals SET cancelled_at = now(), cancelled_by = $2, cancel_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'patient_referral', entityId: id, action: 'cancelamento', oldStatus: 'ativo', newStatus: 'cancelado', reason: b.motivo });
  return verEnc(db, ctx, id);
}

// ------------------------------------------------------------------ carta de retorno

const CARTA_SQL = `SELECT l.*, p.name AS paciente, p.medical_record, p.birth_date::text AS nascimento, a.protocol, a.start_at FROM referral_letters l
  JOIN patients_data p ON p.id = l.patient_id JOIN appointments a ON a.id = l.appointment_id`;
const cartaView = (r: any, tz: string) => ({
  id: r.id as string, codigo: r.code as string, encaminhamento_id: r.referral_id as string, situacao: (r.cancelled_at ? 'cancelada' : 'valida') as 'cancelada' | 'valida',
  paciente: { nome: r.paciente as string, prontuario: r.medical_record as string, nascimento: r.nascimento as string | null }, protocolo: r.protocol as string, atendido_em: diaIso(r.start_at, tz),
  destinatario: { nome: r.recipient_name as string, registro: r.recipient_council as string }, medico: { nome: r.professional_name as string, conselho: r.professional_council as string },
  cid: r.cid as string | null, texto: r.content as string, hash: r.content_sha256 as string, verificacao: formatarVerificacao(r.verification_code), emitida_por: r.issued_by as string, emitida_em: r.issued_at as Date,
  envio: r.sent_at ? { em: r.sent_at as Date, por: r.sent_by as string, forma: ENVIOS[r.sent_via as keyof typeof ENVIOS] } : null,
  cancelamento: r.cancelled_at ? { em: r.cancelled_at as Date, por: r.cancelled_by as string, motivo: r.cancel_reason as string } : null,
});
export type Carta = ReturnType<typeof cartaView>;
export async function verCarta(db: Db, ctx: { timezone: string }, id: string) {
  const { rows: [r] } = await db.query(`${CARTA_SQL} WHERE l.id = $1`, [id]);
  if (!r) throw notFound('Carta de retorno');
  return cartaView(r, ctx.timezone);
}

export async function emitirCarta(db: Db, ctx: Ctx, encId: string, b: z.infer<typeof cartaSchema>) {
  const { rows: [e] } = await db.query(`SELECT r.*, r.referred_on::text AS dia, m.name AS medico, m.council, m.council_number, m.council_state FROM patient_referrals r JOIN referring_physicians m ON m.id = r.physician_id
    WHERE r.id = $1 FOR UPDATE OF r`, [encId]);
  if (!e) throw notFound('Encaminhamento');
  if (e.cancelled_at) throw new AppError(409, 'ENCAMINHAMENTO_CANCELADO', 'O registro deste encaminhamento foi cancelado');
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.status::text AS status, a.start_at, a.patient_id, p.name AS paciente, pf.id AS prof_id, pf.name AS prof_nome, pf.kind AS prof_tipo, pf.council AS prof_conselho
       FROM appointments a JOIN patients_data p ON p.id = a.patient_id LEFT JOIN professionals pf ON pf.id = a.professional_id WHERE a.protocol = $1`, [b.protocolo]);
  if (!a || a.patient_id !== e.patient_id) throw new AppError(404, 'NAO_ENCONTRADO', 'Atendimento deste paciente não encontrado');
  if (!ATIVOS.includes(a.status)) throw new AppError(422, 'ATENDIMENTO_NAO_REALIZADO', 'A carta de retorno sai de um atendimento em andamento ou realizado');
  if (!a.prof_id || !MEDICOS.includes(a.prof_tipo)) throw new AppError(422, 'SEM_MEDICO', 'O atendimento não tem médico: a carta sai em nome do médico do atendimento');
  if (!a.prof_conselho) throw new AppError(422, 'SEM_CONSELHO', `Cadastre o CRM de ${a.prof_nome} (Cadastro → Profissionais) antes de emitir a carta`);
  const tz = ctx.timezone, em = diaIso(a.start_at, tz), hoje = diaIso(new Date(), tz);
  if (em < e.dia) throw new AppError(422, 'ATENDIMENTO_ANTERIOR', 'O atendimento é anterior ao encaminhamento');
  if (hoje > somaDias(em, PRAZO_CARTA_DIAS)) throw new AppError(422, 'FORA_DO_PRAZO', `A carta se emite até ${PRAZO_CARTA_DIAS} dias depois do atendimento`);
  if (b.cid && !b.cid_autorizado) throw new AppError(422, 'CID_SEM_AUTORIZACAO', 'O CID só vai na carta com a autorização expressa do paciente (marque a autorização)');

  const reg = registro(e);
  const texto = `Prezado(a) ${e.medico} (${reg}),\n\nAgradeço o encaminhamento de ${a.paciente}, atendido(a) por mim neste hospital em ${isoBR(em)}.`
    + `\n\nAvaliação: ${b.avaliacao}\n\nConduta: ${b.conduta}${b.seguimento ? `\n\nSeguimento: ${b.seguimento}` : ''}`
    + `${b.cid ? `\n\nCID-10 ${b.cid} (informado com a autorização do paciente).` : ''}\n\nPermaneço à disposição.`;
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('carta_retorno:codigo:' || $1))`, [ctx.tenantId]);
  const ano = hoje.slice(0, 4), { rows: [n] } = await db.query(`SELECT count(*)::int + 1 AS n FROM referral_letters WHERE code LIKE $1`, [`CAR-${ano}-%`]);
  const code = `CAR-${ano}-${String(n.n).padStart(6, '0')}`;
  const hash = sha(JSON.stringify({ code, hospital: ctx.tenantName, medico: [a.prof_nome, a.prof_conselho], destinatario: [e.medico, reg], paciente: a.patient_id, texto }));
  const l = await gravando(db, async () => (await db.query(
    `INSERT INTO referral_letters (tenant_id, code, referral_id, patient_id, appointment_id, professional_id, professional_name, professional_council, recipient_name, recipient_council,
        cid, cid_authorized, content, content_sha256, verification_code, issued_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
    [ctx.tenantId, code, encId, a.patient_id, a.id, a.prof_id, a.prof_nome, a.prof_conselho, e.medico, reg, b.cid ?? null, !!b.cid && b.cid_autorizado, texto, hash, codigoVerificacao(), ator(ctx)])).rows[0],
    new AppError(409, 'JA_EMITIDA', 'Já existe uma carta válida deste atendimento. Para mudar, cancele a atual e emita outra'));
  await audit(db, ctx, { entity: 'referral_letter', entityId: l.id, action: 'emissao', diff: { codigo: code, protocolo: a.protocol, com_cid: !!b.cid } });
  return verCarta(db, ctx, l.id);
}
async function travarCarta(db: Db, id: string) {
  const { rows: [l] } = await db.query(`SELECT cancelled_at, sent_at FROM referral_letters WHERE id = $1 FOR UPDATE`, [id]);
  if (!l) throw notFound('Carta de retorno');
  if (l.cancelled_at) throw new AppError(409, 'JA_CANCELADA', 'A carta já foi cancelada');
  return l;
}
/** O hospital registra como a carta saiu. O sistema não envia: a carta tem dado clínico e vai assinada. */
export async function registrarEnvio(db: Db, ctx: Ctx, id: string, b: z.infer<typeof envioSchema>) {
  if ((await travarCarta(db, id)).sent_at) throw new AppError(409, 'JA_ENVIADA', 'O envio desta carta já foi registrado');
  await db.query(`UPDATE referral_letters SET sent_at = now(), sent_by = $2, sent_via = $3 WHERE id = $1`, [id, ator(ctx), b.forma]);
  await audit(db, ctx, { entity: 'referral_letter', entityId: id, action: 'envio', newStatus: 'enviada', reason: ENVIOS[b.forma] });
  return verCarta(db, ctx, id);
}
export async function cancelarCarta(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  await travarCarta(db, id);
  await db.query(`UPDATE referral_letters SET cancelled_at = now(), cancelled_by = $2, cancel_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'referral_letter', entityId: id, action: 'cancelamento', oldStatus: 'valida', newStatus: 'cancelada', reason: b.motivo });
  return verCarta(db, ctx, id);
}

// ------------------------------------------------------------------ impressão e conferência pública

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const diaBR = (d: Date | string, tz: string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });
export function paginaImpressa(c: Carta, hospital: string, tz: string, url: string) {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Carta de retorno ${esc(c.codigo)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:720px;margin:0 auto;padding:20px 16px 48px;color:#1f2933;background:#f7f9fa;line-height:1.5}
.muted{color:#5f6b76}.card{border:1px solid #f3b2b2;background:#fdecec;border-radius:12px;padding:10px 14px;margin:10px 0}${ESTILO_IMPRESSO}</style></head>
<body><div class="doc">${c.cancelamento ? `<div class="card erro">Carta CANCELADA em ${esc(diaBR(c.cancelamento.em, tz))}: ${esc(c.cancelamento.motivo)}</div>` : ''}
<p class="muted">${esc(hospital)}</p><h1>Carta de retorno ao médico</h1>
<p class="muted small">Paciente: ${esc(c.paciente.nome)}${c.paciente.nascimento ? ` · nascimento ${esc(isoBR(c.paciente.nascimento))}` : ''} · prontuário ${esc(c.paciente.prontuario)}</p>
<p class="texto">${esc(c.texto).replace(/\n/g, '<br>')}</p>
<p>${esc(diaBR(c.emitida_em, tz))}.</p>
<div class="assinatura"><div class="linha-ass"></div>${esc(c.medico.nome)}<br>${esc(c.medico.conselho)}<div class="muted">assinatura e carimbo</div></div>
<p class="muted small">Carta ${esc(c.codigo)} · código de verificação <b>${esc(c.verificacao)}</b> · confira em ${esc(url)}</p></div>
<p class="muted small naoimprime">Imprima pelo navegador (Ctrl+P). Hash do conteúdo: ${esc(c.hash)}</p></body></html>`;
}
export async function localizar(db: Db, codigo: string) {
  const c = codigo.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-HJ-NP-Z2-9]{10}$/.test(c)) return null;
  const { rows: [r] } = await db.query(`SELECT * FROM referral_letter_lookup($1)`, [c]);
  return (r ?? null) as { letter_id: string; tenant_id: string } | null;
}
/** Quem recebe confere que a carta existe, de quem é e para quem vai; sem o texto e sem o CID. */
export async function conferencia(db: Db, id: string, tenantId: string) {
  const { rows: [t] } = await db.query(`SELECT name, timezone FROM tenants WHERE id = $1`, [tenantId]);
  const c = await verCarta(db, { timezone: t.timezone }, id);
  return { hospital: t.name as string, tz: t.timezone as string, codigo: c.codigo, cancelado_em: c.cancelamento?.em ?? null, paciente: abreviar(c.paciente.nome),
           destinatario: `${c.destinatario.nome} · ${c.destinatario.registro}`, medico: c.medico, atendido_em: c.atendido_em, emitido_em: c.emitida_em, hash: c.hash };
}
