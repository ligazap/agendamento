/**
 * Portal do paciente (ADR-090), sem senha:
 *  - A recepção (por prontuário) ou o agente do WhatsApp (pelo telefone da conversa) gera um link pessoal. O link não expira para
 *    quem usa: a validade (1 ano) é renovada a cada acesso e a cada novo agendamento, vencendo só após 1 ano de inatividade (ADR-672).
 *    Gerar outro revoga o anterior. O link vai pelo WhatsApp (evento `patient.portal`) ou é copiado pela recepção.
 *  - Abrir o link pede a data de nascimento. Acertou: sessão de 30 min (renovada a cada acesso) num cookie HttpOnly.
 *    Cinco erros bloqueiam o link. No banco ficam só os hashes do link e da sessão.
 *  - No portal o paciente vê os próximos agendamentos (com o preparo), confirma presença ou cancela (mesmas regras do
 *    WhatsApp), acompanha os laudos e o histórico, vê o que está em aberto (particular) e cuida da privacidade:
 *    consentimentos e pedidos LGPD.
 */
import * as avisoAtraso from './avisoAtraso.js';
import * as preparoConf from './preparoConfirmado.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx, TenantSettings } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { normalizePhone } from '../lib/format.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { cancelAppointment, confirmAppointment } from './appointments.js';
import * as lgpd from './lgpd.js';
import { pendentesDoPaciente } from './assinatura.js';
import { doPaciente as documentosMedicos } from './atestados.js';
import { doPaciente as receitasDoPaciente } from './receituario.js';
import { doPaciente as retornosDoPaciente } from './retornos.js';
import { doPaciente as encaminhamentosDoPaciente } from './encaminhamentos.js';
import { doPaciente as pedidosDoPaciente } from './pedidoExames.js';
import { SQL_PORTAL_LAB } from './laboratorio.js';
import { doPaciente as relatoriosDoPaciente, FINALIDADE_NOME } from './relatorioMedico.js';
import { doPortal as sintomasDoPortal } from './diarioSintomas.js';
import { doPaciente as faltasDoPaciente } from './buscaAtiva.js';
import { listaDoPaciente as remediosDoPaciente } from './conciliacao.js';
import { ativosDoPaciente as cateteresDoPaciente } from './cateteres.js';
import { PORTAL_SQL as DISTRESS_SQL, portalDe as distressDe } from './distress.js';
import { PORTAL_SQL as SOBREVIVENCIA_SQL, portalDe as sobrevivenciaDe } from './sobrevivencia.js';
import * as prazoCancel from './prazoCancelamento.js';
import * as filaVirtual from './filaVirtual.js';
import * as convites from './convites.js';
import { doPacienteHoje as senhasDeHoje, chegadaDisponivel, chegadasPossiveis } from './chamada.js';
import { podeResponderPeloPortal, situacoes as questionarios } from './preConsulta.js';
import { registrar as registrarPreCheckin, JANELA_HORAS as PRECHECK_HORAS } from './preCheckin.js';
import * as obito from './registroObito.js';

// ADR-672: o link não expira para paciente ativo — a validade é renovada a cada acesso e a cada novo agendamento;
// só vence após 1 ano sem uso. Revogar/bloquear seguem sendo o controle de segurança (LGPD).
export const LINK_DIAS = 365;
export const SESSAO_MIN = 30;
export const TENTATIVAS = 5;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

export const linkSchema = z.object({
  prontuario: z.string().trim().min(1).max(40).optional(),
  telefone: z.string().trim().min(8).max(30).optional(),
  cpf: z.string().trim().max(20).optional(),
  enviar_link: z.boolean().default(true),
}).refine((b) => !!b.prontuario || !!b.telefone, { message: 'Informe o prontuário ou o telefone', path: ['prontuario'] });
export const listaLinksSchema = z.object({ prontuario: z.string().trim().min(1).max(40).optional() });
export const revogarSchema = z.object({ motivo: z.string().trim().min(5).max(200) });
export const nascimentoSchema = z.object({ nascimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
export const cancelarSchema = z.object({ motivo: z.string().trim().min(3).max(300) });
const marcado = z.literal('sim').optional();
export const preCheckinSchema = z.object({ dados: marcado, convenio: marcado, documentos: marcado,
  observacao: z.string().trim().max(300).optional().transform((v) => v || undefined) });
export const consentSchema = z.object({ finalidade: z.enum(Object.keys(lgpd.FINALIDADES) as [keyof typeof lgpd.FINALIDADES]), concedido: z.enum(['sim', 'nao']) });
export const pedidoSchema = z.object({
  tipo: z.enum(Object.keys(lgpd.TIPOS) as [keyof typeof lgpd.TIPOS]),
  detalhes: z.string().trim().min(5).max(2000),
});

// ---------------------------------------------------------------- equipe: gerar, listar e revogar links

async function acharPaciente(db: Db, ctx: Ctx, b: z.infer<typeof linkSchema>) {
  if (ctx.isBot) {
    // o agente só gera link para o titular do telefone da conversa
    if (!b.telefone) throw new AppError(422, 'TELEFONE_OBRIGATORIO', 'Informe o telefone da conversa');
    const { rows } = await db.query(
      `SELECT id, name, medical_record, birth_date, phone_whatsapp, cpf FROM patients WHERE phone_hash = private.pii_hash($1) ORDER BY created_at`,
      [normalizePhone(b.telefone)]);
    const cpf = b.cpf?.replace(/\D/g, '');
    const alvo = cpf ? rows.filter((r: any) => r.cpf === cpf) : rows;
    if (!alvo.length) throw notFound('Paciente com esse telefone');
    if (alvo.length > 1) throw new AppError(409, 'VARIOS_PACIENTES', 'Mais de um paciente com esse telefone: informe o CPF do titular');
    return alvo[0];
  }
  if (!b.prontuario) throw new AppError(422, 'PRONTUARIO_OBRIGATORIO', 'Informe o prontuário');
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record, birth_date, phone_whatsapp FROM patients WHERE medical_record = $1`, [b.prontuario]);
  if (!p) throw notFound('Paciente');
  return p;
}

const linkView = (l: any) => {
  const agora = Date.now();
  const situacao = l.revoked_at ? 'revogado' : l.blocked_at ? 'bloqueado' : new Date(l.expires_at).getTime() < agora ? 'vencido' : 'ativo';
  return {
    id: l.id, situacao, paciente: { nome: l.paciente, prontuario: l.medical_record }, criado_em: l.created_at, criado_por: l.created_by,
    vence_em: l.expires_at, enviado_em: l.sent_at, primeiro_acesso_em: l.verified_at, ultimo_acesso_em: l.last_access_at, acessos: l.access_count,
    tentativas_erradas: l.failed_attempts, revogado: l.revoked_at ? { em: l.revoked_at, por: l.revoked_by } : null,
  };
};
const LINK_SQL = `SELECT l.*, p.name AS paciente, p.medical_record FROM portal_links l JOIN patients p ON p.id = l.patient_id`;

export async function gerarLink(db: Db, ctx: Ctx, b: z.infer<typeof linkSchema>, baseUrl: string) {
  const p = await acharPaciente(db, ctx, b);
  if (await obito.ativo(db, p.id)) throw new AppError(422, 'PACIENTE_FALECIDO', 'Há registro de óbito do paciente: o portal não é liberado');
  if (!p.birth_date) throw new AppError(422, 'SEM_DATA_NASCIMENTO', 'O portal confere a data de nascimento: complete o cadastro do paciente antes');
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('portal:' || $1::text))`, [p.id]);
  const { rowCount: revogados } = await db.query(
    `UPDATE portal_links SET revoked_at = now(), revoked_by = $2 WHERE patient_id = $1 AND revoked_at IS NULL AND blocked_at IS NULL`, [p.id, `${ator(ctx)}: novo link`]);
  await db.query(`UPDATE portal_sessions s SET ended_at = now() FROM portal_links l WHERE l.id = s.link_id AND l.patient_id = $1 AND s.ended_at IS NULL`, [p.id]);
  const token = randomBytes(24).toString('base64url');
  const { rows: [l] } = await db.query(
    `INSERT INTO portal_links (tenant_id, patient_id, token_hash, expires_at, created_by) VALUES ($1,$2,$3, now() + make_interval(days => $4), $5) RETURNING id, expires_at`,
    [ctx.tenantId, p.id, sha(token), LINK_DIAS, ator(ctx)]);
  const link = `${baseUrl}/portal/l/${token}`;
  const avisos: string[] = [];
  let enviado = false;
  if (b.enviar_link) {
    if (!p.phone_whatsapp) avisos.push('Paciente sem WhatsApp no cadastro: copie o link e envie por outro canal');
    else {
      const nome = String(p.name).split(' ')[0];
      await enqueue(db, ctx.tenantId, 'patient.portal', {
        paciente: { nome: p.name, telefone: p.phone_whatsapp, prontuario: p.medical_record },
        portal: { link, vence_em: l.expires_at },
        mensagem_whatsapp: [`🔐 *Seu portal do paciente — ${ctx.tenantName}*`, `Olá, ${nome}! Pelo link abaixo você vê seus agendamentos e o preparo, `
          + 'confirma ou cancela, acompanha seus laudos e cuida dos seus dados.', '', link, '',
          `O link é pessoal e pede sua data de nascimento. Guarde-o: o acesso continua válido enquanto você usar. Não repasse.`].join('\n'),
      });
      await db.query(`UPDATE portal_links SET sent_at = now() WHERE id = $1`, [l.id]);
      enviado = true;
    }
  }
  await audit(db, ctx, { entity: 'portal_link', entityId: l.id, action: 'inclusao', diff: { prontuario: p.medical_record, enviado, anteriores_revogados: revogados } });
  const { rows: [v] } = await db.query(`${LINK_SQL} WHERE l.id = $1`, [l.id]);
  return { ...linkView(v), link, link_enviado: enviado, avisos };
}

/**
 * ADR-672: garante que o paciente tenha um link do portal no ato do agendamento (junto ao comprovante), sem trocar o link
 * que ele já usa. Se há link ativo, só renova a validade (e não devolve a URL, que não é recuperável). Se não há, cria um
 * novo e devolve a URL para o comprovante. Nunca derruba o agendamento: sem data de nascimento ou com óbito, apenas informa.
 */
export async function garantirLink(db: Db, ctx: Ctx, patientId: string, baseUrl: string) {
  const { rows: [p] } = await db.query(`SELECT id, birth_date, medical_record FROM patients WHERE id = $1`, [patientId]);
  if (!p) return null;
  if (await obito.ativo(db, p.id)) return { ja_ativo: false, link: null as string | null, bloqueado: 'obito' as const };
  if (!p.birth_date) return { ja_ativo: false, link: null as string | null, bloqueado: 'sem_nascimento' as const };
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('portal:' || $1::text))`, [p.id]);
  const { rows: [atv] } = await db.query(
    `SELECT id FROM portal_links WHERE patient_id = $1 AND revoked_at IS NULL AND blocked_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`, [p.id]);
  if (atv) {
    await db.query(`UPDATE portal_links SET expires_at = now() + make_interval(days => $2) WHERE id = $1`, [atv.id, LINK_DIAS]);
    return { ja_ativo: true, link: null as string | null };
  }
  const token = randomBytes(24).toString('base64url');
  const { rows: [l] } = await db.query(
    `INSERT INTO portal_links (tenant_id, patient_id, token_hash, expires_at, created_by) VALUES ($1,$2,$3, now() + make_interval(days => $4), $5) RETURNING id`,
    [ctx.tenantId, p.id, sha(token), LINK_DIAS, `${ator(ctx)}: comprovante`]);
  await audit(db, ctx, { entity: 'portal_link', entityId: l.id, action: 'inclusao', diff: { prontuario: p.medical_record, origem: 'comprovante' } });
  return { ja_ativo: false, link: `${baseUrl}/portal/l/${token}` as string | null };
}

/** O mesmo, a partir do agendamento (usado ao emitir o comprovante). */
export async function garantirLinkDoAgendamento(db: Db, ctx: Ctx, appointmentId: string, baseUrl: string) {
  const { rows: [a] } = await db.query(`SELECT patient_id FROM appointments WHERE id = $1`, [appointmentId]);
  return a ? garantirLink(db, ctx, a.patient_id, baseUrl) : null;
}

export async function listarLinks(db: Db, q: z.infer<typeof listaLinksSchema>) {
  const { rows } = await db.query(`${LINK_SQL} WHERE ($1::text IS NULL OR p.medical_record = $1) ORDER BY l.created_at DESC LIMIT 100`, [q.prontuario ?? null]);
  return { links: rows.map(linkView) };
}

export async function revogarLink(db: Db, ctx: Ctx, id: string, b: z.infer<typeof revogarSchema>) {
  const { rows: [l] } = await db.query(`SELECT * FROM portal_links WHERE id = $1 FOR UPDATE`, [id]);
  if (!l) throw notFound('Link do portal');
  if (l.revoked_at) throw new AppError(409, 'LINK_JA_REVOGADO', 'O link já foi revogado');
  await db.query(`UPDATE portal_links SET revoked_at = now(), revoked_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await db.query(`UPDATE portal_sessions SET ended_at = now() WHERE link_id = $1 AND ended_at IS NULL`, [id]);
  await audit(db, ctx, { entity: 'portal_link', entityId: id, action: 'revogacao', reason: b.motivo });
  const { rows: [v] } = await db.query(`${LINK_SQL} WHERE l.id = $1`, [id]);
  return linkView(v);
}

// ---------------------------------------------------------------- acesso do paciente

const formatoToken = (t: string) => /^[A-Za-z0-9_-]{32}$/.test(t);

/** Sem login: do token do link ao hospital. */
export async function localizarLink(db: Db, token: string) {
  if (!formatoToken(token)) return null;
  const { rows: [r] } = await db.query(`SELECT * FROM portal_link_lookup($1)`, [sha(token)]);
  return (r ?? null) as { link_id: string; tenant_id: string } | null;
}
/** Sem login: do cookie da sessão ao hospital. */
export async function localizarSessao(db: Db, token: string) {
  if (!formatoToken(token)) return null;
  const { rows: [r] } = await db.query(`SELECT * FROM portal_session_lookup($1)`, [sha(token)]);
  return (r ?? null) as { session_id: string; link_id: string; tenant_id: string } | null;
}

async function hospital(db: Db, tenantId: string) {
  const { rows: [t] } = await db.query(`SELECT name, timezone, settings, licenses FROM tenants WHERE id = $1`, [tenantId]);
  return t as { name: string; timezone: string; settings: TenantSettings; licenses: Record<string, boolean> };
}

/** Estado do link para a tela de entrada. */
export async function estadoLink(db: Db, linkId: string, tenantId: string) {
  const { rows: [l] } = await db.query(`${LINK_SQL} WHERE l.id = $1`, [linkId]);
  const t = await hospital(db, tenantId);
  return { hospital: t.name, primeiro_nome: String(l.paciente).split(' ')[0], situacao: linkView(l).situacao, restantes: TENTATIVAS - l.failed_attempts };
}

/** Confere a data de nascimento: abre a sessão ou conta o erro (5 bloqueiam). */
export async function conferir(db: Db, linkId: string, tenantId: string, b: z.infer<typeof nascimentoSchema>, ip: string, ua: string) {
  const { rows: [l] } = await db.query(
    `SELECT l.*, to_char(p.birth_date, 'YYYY-MM-DD') AS nasc, p.name FROM portal_links l JOIN patients p ON p.id = l.patient_id WHERE l.id = $1 FOR UPDATE OF l`, [linkId]);
  const pac = { tenantId, actorName: String(l.name), ip };
  if (linkView(l).situacao !== 'ativo') return { ok: false as const, situacao: linkView(l).situacao, restantes: 0 };
  const certo = l.nasc && b.nascimento.length === l.nasc.length && timingSafeEqual(Buffer.from(b.nascimento), Buffer.from(l.nasc));
  if (!certo) {
    const n = l.failed_attempts + 1;
    await db.query(`UPDATE portal_links SET failed_attempts = $2::int, blocked_at = CASE WHEN $2::int >= $3::int THEN now() END WHERE id = $1`, [linkId, n, TENTATIVAS]);
    if (n >= TENTATIVAS) await registrar(db, pac, linkId, 'bloqueio', { tentativas: n });
    return { ok: false as const, situacao: n >= TENTATIVAS ? 'bloqueado' : 'ativo', restantes: TENTATIVAS - n };
  }
  const token = randomBytes(24).toString('base64url');
  await db.query(
    `INSERT INTO portal_sessions (tenant_id, link_id, session_hash, expires_at, ip, user_agent) VALUES ($1,$2,$3, now() + make_interval(mins => $4), $5, $6)`,
    [tenantId, linkId, sha(token), SESSAO_MIN, ip.slice(0, 60), ua.slice(0, 300) || null]);
  // ADR-672: cada acesso renova a validade (janela deslizante de 1 ano), então o link não expira para quem usa.
  await db.query(`UPDATE portal_links SET failed_attempts = 0, verified_at = coalesce(verified_at, now()), expires_at = now() + make_interval(days => $2) WHERE id = $1`, [linkId, LINK_DIAS]);
  await registrar(db, pac, linkId, 'acesso', null);
  return { ok: true as const, sessao: token };
}

async function registrar(db: Db, p: { tenantId: string; actorName: string; ip: string }, linkId: string, action: string, diff: unknown) {
  await db.query(
    `INSERT INTO audit_logs (tenant_id, entity, entity_id, action, origin, actor_type, actor_id, actor_name, ip, diff)
     VALUES ($1, 'portal_link', $2, $3, 'sistema', 'paciente', NULL, $4, $5, $6)`,
    [p.tenantId, linkId, action, `${p.actorName} (portal do paciente)`, p.ip.slice(0, 60), diff ? JSON.stringify(diff) : null]);
}

/** Sessão válida: renova a validade e devolve o contexto do paciente (as ações passam pelas mesmas regras do WhatsApp). */
export async function abrirSessao(db: Db, s: { session_id: string; link_id: string; tenant_id: string }, ip: string, requestId: string) {
  const { rows: [l] } = await db.query(
    `SELECT l.*, p.id AS pid, p.name, p.medical_record, p.phone_whatsapp, p.cpf FROM portal_links l JOIN patients p ON p.id = l.patient_id WHERE l.id = $1`, [s.link_id]);
  if (!l || linkView(l).situacao !== 'ativo') {
    await db.query(`UPDATE portal_sessions SET ended_at = now() WHERE id = $1`, [s.session_id]);
    return null;
  }
  await db.query(`UPDATE portal_sessions SET expires_at = now() + make_interval(mins => $2) WHERE id = $1`, [s.session_id, SESSAO_MIN]);
  // ADR-672: uso renova a validade do link (janela deslizante de 1 ano).
  await db.query(`UPDATE portal_links SET last_access_at = now(), access_count = access_count + 1, expires_at = now() + make_interval(days => $2) WHERE id = $1`, [s.link_id, LINK_DIAS]);
  const t = await hospital(db, s.tenant_id);
  const ctx = {
    tenantId: s.tenant_id, tenantName: t.name, timezone: t.timezone, actorType: 'paciente', actorId: l.pid, actorName: l.name,
    role: 'paciente', origin: 'sistema', isBot: true, settings: t.settings, licenses: t.licenses ?? {}, requestId, ip,
  } as unknown as Ctx;
  return { ctx, paciente: { id: l.pid as string, nome: l.name as string, prontuario: l.medical_record as string, telefone: l.phone_whatsapp as string | null, cpf: l.cpf as string | null },
           vence_em: l.expires_at as Date };
}
export type Sessao = NonNullable<Awaited<ReturnType<typeof abrirSessao>>>;

export async function sair(db: Db, sessionId: string) {
  await db.query(`UPDATE portal_sessions SET ended_at = now() WHERE id = $1`, [sessionId]);
}

// ---------------------------------------------------------------- o que o paciente vê

export async function painel(db: Db, s: Sessao) {
  const pid = s.paciente.id;
  const [prox, hist, fin, ped] = await Promise.all([
    db.query(
      `SELECT a.id, a.protocol, a.type, a.status, a.start_at, a.end_at, pr.name AS procedimento, pf.name AS profissional, r.name AS sala,
              pp.title AS preparo_titulo, pp.instructions AS preparo, pp.fasting_hours, pp.requires_companion,
              EXISTS (SELECT 1 FROM telehealth_sessions t WHERE t.appointment_id = a.id AND t.status IN ('agendada','em_andamento')) AS tele,
              EXISTS (SELECT 1 FROM prechecks pc WHERE pc.appointment_id = a.id) AS precheck_feito,
              (SELECT n.decision FROM late_arrival_notices n WHERE n.appointment_id = a.id) AS atraso,
              EXISTS (SELECT 1 FROM prep_confirmation_rules pcr WHERE pcr.preparo_id = pr.preparo_id AND pcr.active) AS preparo_confirmar,
              (SELECT c.answer FROM prep_confirmations c WHERE c.appointment_id = a.id) AS preparo_resposta,
              (${prazoCancel.SQL_HORAS}) AS prazo_horas,
              -- kit da primeira consulta (ADR-565) e atraso do médico no dia (ADR-564)
              CASE WHEN a.subtype::text = 'primeira_consulta' THEN (SELECT k.body FROM first_visit_kits k WHERE k.active
                     AND (k.specialty_id = pr.specialty_id OR k.specialty_id IS NULL) ORDER BY k.specialty_id NULLS LAST LIMIT 1) END AS kit,
              (SELECT sp.name FROM specialties sp WHERE sp.id = pr.specialty_id) AS especialidade,
              (SELECT d.minutes FROM professional_delays d WHERE d.professional_id = a.professional_id AND d.cleared_at IS NULL
                 AND d.day = (a.start_at AT TIME ZONE $2)::date) AS atraso_medico
         FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id
         LEFT JOIN rooms r ON r.id = a.room_id LEFT JOIN preparos pp ON pp.id = pr.preparo_id
        WHERE a.patient_id = $1 AND a.status IN ('agendado','confirmado','em_atendimento') AND a.end_at > now()
        ORDER BY a.start_at LIMIT 20`, [pid, s.ctx.timezone]),
    db.query(
      `SELECT a.id, a.protocol, a.type, a.start_at, pr.name AS procedimento, pf.name AS profissional,
              e.status AS laudo, e.released_at, e.critical, e.delivered_at, e.delivery_channel,
              EXISTS (SELECT 1 FROM exam_report_files f WHERE f.appointment_id = a.id AND f.portal = true AND f.removed_at IS NULL) AS laudo_baixavel
         FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id
         LEFT JOIN exam_reports e ON e.appointment_id = a.id
        WHERE a.patient_id = $1 AND a.status = 'realizado' AND a.start_at > now() - interval '12 months'
        ORDER BY a.start_at DESC LIMIT 30`, [pid]),
    db.query(
      `SELECT a.start_at, pr.name AS procedimento, f.amount_expected::float AS valor
         FROM financial_records f JOIN appointments a ON a.id = f.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
        WHERE f.patient_id = $1 AND f.status = 'particular_pendente' AND a.status = 'realizado' AND f.amount_expected > 0
        ORDER BY a.start_at`, [pid]),
    // pedidos LGPD e convites de agendamento (ADR-199) numa ida só
    db.query(
      `SELECT coalesce((SELECT json_agg(x) FROM (SELECT protocol, kind, status, received_on, due_on, answered_at FROM privacy_requests
                                                  WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 10) x), '[]'::json) AS pedidos,
              (${convites.SQL_PORTAL}) AS convites,
              ${SQL_PORTAL_LAB} AS laboratorio`, [pid, s.ctx.timezone]),   // resultados de laboratório liberados (ADR-668)
  ]);
  const cons = await lgpd.consentimentos(db, s.paciente.prontuario);
  const documentos = await pendentesDoPaciente(db, pid);
  const atestados = (await documentosMedicos(db, pid)).map((d) => ({ id: d.id, codigo: d.codigo, tipo: d.tipo, emitido_em: d.emitido_em, acompanhante: d.acompanhante }));
  const cancelMin = s.ctx.settings.bot_cancel_min_hours ?? 0, agora = Date.now();
  const prazos = new Map<string, number>(prox.rows.filter((a: any) => a.prazo_horas !== null).map((a: any) => [a.id, a.prazo_horas])); // ADR-193
  const receitas = (await receitasDoPaciente(db, pid)).map((r) => ({ id: r.id, codigo: r.codigo, tipo: r.tipo, situacao: r.situacao, emitida_em: r.emitida_em, validade: r.validade, itens: r.itens.length }));
  const hojeP = new Date().toLocaleDateString('en-CA', { timeZone: s.ctx.timezone });
  const retornos = (await retornosDoPaciente(db, s.ctx, pid)).map((r) => {
    const de = new Date(Date.parse(`${r.data_prevista}T12:00:00Z`) - r.tolerancia_dias * 86_400_000).toISOString().slice(0, 10);
    return { id: r.id, situacao: r.situacao, data_prevista: r.data_prevista, profissional: r.profissional?.nome ?? null,
             procedimento: { id: r.procedimento.id, nome: r.procedimento.nome }, agendado_para: r.agendamento?.inicio ?? null,
             marcar_pelo_portal: r.procedimento.portal && r.situacao !== 'agendado', marcar_a_partir_de: de > hojeP ? de : hojeP };
  });
  const senhasPac = await senhasDeHoje(db, s.ctx, pid);
  const posFila = await filaVirtual.doPaciente(db, s.ctx, senhasPac.filter((q) => q.situacao === 'aguardando').map((q) => q.id)); // ADR-195
  const senhas = senhasPac.map((q) => ({ senha: q.senha, situacao: q.situacao, sala: q.chamada?.sala ?? q.sala.nome,
    procedimento: q.agendamento.procedimento, chamada_em: q.chamada?.em ?? null, fila: posFila.get(q.id) ?? null }));
  const qst = await questionarios(db, prox.rows.map((a: any) => a.id));
  const encaminhamentos = (await encaminhamentosDoPaciente(db, s.ctx, pid)).map((e) => ({ id: e.id, codigo: e.codigo, destino: e.destino,
    especialidade: e.especialidade.nome, servico: e.servico, prioridade: e.prioridade, situacao: e.situacao, emitido_em: e.emitido_em,
    agendado_para: e.agendamento?.inicio ?? null, marcar_pelo_portal: !!e.procedimento?.portal && ['pendente', 'atrasado'].includes(e.situacao),
    procedimento_id: e.procedimento?.id ?? null }));
  const pedidosExames = (await pedidosDoPaciente(db, s.ctx, pid)).map((x) => ({ id: x.id, codigo: x.codigo, situacao: x.situacao, urgente: x.urgente,
    emitido_em: x.emitido_em, itens: x.itens.map((i) => ({ exame: i.exame, situacao: i.situacao, procedimento_id: i.procedimento_id,
      marcar_pelo_portal: i.marcar_pelo_portal && i.situacao === 'pendente', agendado_para: i.agendamento?.inicio ?? null })) }));
  const relatorios = (await relatoriosDoPaciente(db, s.ctx, pid)).map((r) => ({ id: r.id, codigo: r.codigo, finalidade: FINALIDADE_NOME[r.finalidade],
    destinatario: r.destinatario, medico: r.medico.nome, emitido_em: r.emitido_em }));
  const chegadas = await chegadaDisponivel(db) ? await chegadasPossiveis(db, s.ctx, pid) : [];
  const sd = await sintomasDoPortal(db, pid);
  const sintomas = { pode: sd.pode, relatos: sd.relatos.slice(0, 5).map((r) => ({
    em: r.relatado_em, severidade: r.severidade, alerta: r.alerta?.situacao ?? null, contato_em: r.alerta?.contato?.em ?? null,
    temperatura: r.temperatura, sintomas: r.itens.filter((i) => i.grau > 0).map((i) => `${i.nome} (${i.grau_nome})`) })) };
  const faltas = (await faltasDoPaciente(db, pid)).map((f) => ({ id: f.id, em: f.data, procedimento: f.procedimento.nome, procedimento_id: f.procedimento.id,
    marcar_pelo_portal: f.procedimento.portal }));
  const remedios = await remediosDoPaciente(db, pid);
  const laboratorio = (ped.rows[0].laboratorio ?? []) as { id: string; codigo: string; liberado_em: string; exames: string[];
    resultados: { nome: string; codigo: string; valor: number; unidade: string; casas: number; ref_min: number | null; ref_max: number | null; alterado: boolean }[] }[];   // ADR-668
  const cateteres = (await cateteresDoPaciente(db, pid)).map((c) => ({ nome: c.nome, local: c.local, proxima_manutencao: c.proxima_manutencao, vencido: c.vencido }));
  // distress (ADR-117) e plano de sobrevivência (ADR-120) numa consulta só: o painel tem teto de consultas
  const { rows: [onco] } = await db.query(`SELECT ${DISTRESS_SQL}, ${SOBREVIVENCIA_SQL},
      (SELECT coalesce(json_agg(z), '[]') FROM (
         SELECT id, code AS codigo, professional_name AS medico, discharge_date AS alta_em, issued_at AS emitido_em
           FROM discharge_summaries WHERE patient_id = $1 AND cancelled_at IS NULL AND issued_at > now() - interval '12 months'
           ORDER BY issued_at DESC LIMIT 30) z) AS sumarios`, [pid]);
  const distress = distressDe(onco);
  const sobrevivencia = sobrevivenciaDe(onco, new Date().toLocaleDateString('sv-SE', { timeZone: s.ctx.timezone }));
  const sumarios = (onco.sumarios as any[]).map((d) => ({ id: d.id as string, codigo: d.codigo as string,
    medico: d.medico as string, alta_em: String(d.alta_em).slice(0, 10), emitido_em: d.emitido_em as string }));
  return {
    chegadas,
    sintomas,
    faltas,
    remedios,
    cateteres,
    distress,
    sobrevivencia,
    documentos,
    atestados,
    relatorios,
    sumarios,
    receitas,
    retornos,
    encaminhamentos,
    pedidosExames,
    laboratorio,
    senhas,
    convites: ped.rows[0].convites as { id: string; procedimento_id: string; procedimento: string; valido_ate: string; observacao: string | null }[],
    proximos: prox.rows.map((a: any) => ({
      id: a.id, protocolo: a.protocol, tipo: a.type, situacao: a.status, inicio: a.start_at, procedimento: a.procedimento, profissional: a.profissional,
      sala: a.sala, teleconsulta: a.tele, especialidade: (a.especialidade ?? null) as string | null,
      kit_primeira_consulta: (a.kit ?? null) as string | null, atraso_medico_min: (a.atraso_medico ?? null) as number | null,
      preparo: a.preparo || a.preparo_titulo ? { titulo: a.preparo_titulo, instrucoes: a.preparo, jejum_horas: a.fasting_hours, acompanhante: a.requires_companion } : null,
      questionario: (qst.get(a.id) ?? 'pendente') as 'pendente' | 'respondido' | 'revisado', pode_responder_questionario: podeResponderPeloPortal(a),
      pode_confirmar: a.status === 'agendado' && new Date(a.start_at).getTime() > agora,
      pre_checkin_feito: !!a.precheck_feito,
      pode_pre_checkin: !a.precheck_feito && ['agendado', 'confirmado'].includes(a.status) && new Date(a.start_at).getTime() > agora
        && new Date(a.start_at).getTime() - agora <= PRECHECK_HORAS * 3_600_000,
      cancelar_ate_horas: prazos.get(a.id) ?? cancelMin,
      // aviso de atraso (ADR-213): nas 12 horas antes do horário
      atraso_avisado: (a.atraso ?? null) as 'dentro' | 'fora' | null,
      pode_avisar_atraso: ['agendado', 'confirmado'].includes(a.status) && new Date(a.start_at).getTime() - agora <= 12 * 3_600_000
        && agora - new Date(a.start_at).getTime() <= 3_600_000,
      // preparo confirmado (ADR-214)
      preparo_confirmacao: a.preparo_confirmar && ['agendado', 'confirmado'].includes(a.status) ? { resposta: (a.preparo_resposta ?? null) as string | null } : null,
      pode_cancelar: ['agendado', 'confirmado'].includes(a.status) && new Date(a.start_at).getTime() - agora >= (prazos.get(a.id) ?? cancelMin) * 3_600_000,
      // remarcar pelo portal (ADR-607): no mesmo prazo do cancelamento, consulta e exame
      pode_remarcar: ['agendado', 'confirmado'].includes(a.status) && ['consulta', 'exame'].includes(a.type)
        && new Date(a.start_at).getTime() - agora >= (prazos.get(a.id) ?? cancelMin) * 3_600_000,
    })),
    cancelamento_ate_horas: cancelMin,
    historico: hist.rows.map((a: any) => ({
      protocolo: a.protocol, tipo: a.type, inicio: a.start_at, procedimento: a.procedimento, profissional: a.profissional,
      // laudo com achado crítico: o médico conversa antes; o portal não antecipa
      laudo: !a.laudo ? (a.type === 'exame' ? 'aguardando' : null) : a.laudo === 'em_laudo' ? 'em_andamento'
        : a.delivered_at ? 'entregue' : a.critical ? 'contato' : 'pronto',
      laudo_entregue_em: a.delivered_at,
      laudo_id: a.laudo_baixavel ? (a.id as string) : null,   // laudo em PDF para baixar no portal (ADR-652)
    })),
    financeiro: { total: Math.round(fin.rows.reduce((t: number, f: any) => t + f.valor, 0) * 100) / 100,
                  itens: fin.rows.map((f: any) => ({ data: f.start_at, procedimento: f.procedimento, valor: f.valor })) },
    privacidade: {
      consentimentos: Object.entries(lgpd.FINALIDADES).map(([k, rotulo]) => ({ finalidade: k, rotulo, concedido: cons.atual[k]?.concedido ?? null })),
      pedidos: (ped.rows[0].pedidos as any[]).map((r: any) => ({ protocolo: r.protocol, tipo: lgpd.TIPOS[r.kind as keyof typeof lgpd.TIPOS] ?? r.kind, situacao: r.status,
                                          recebido_em: r.received_on, prazo: r.due_on, respondido_em: r.answered_at })),
    },
  };
}

async function doPaciente(db: Db, s: Sessao, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw notFound('Agendamento');
  const { rows: [a] } = await db.query(`SELECT 1 FROM appointments WHERE id = $1 AND patient_id = $2`, [id, s.paciente.id]);
  if (!a) throw notFound('Agendamento');
}
const titular = (s: Sessao) => (s.paciente.telefone ? { telefone: s.paciente.telefone } : { cpf: s.paciente.cpf ?? '' });

export async function confirmar(db: Db, s: Sessao, id: string) {
  await doPaciente(db, s, id);
  return confirmAppointment(db, s.ctx, id, titular(s));
}

export async function preCheckin(db: Db, s: Sessao, id: string, b: z.infer<typeof preCheckinSchema>) {
  await doPaciente(db, s, id);
  return registrarPreCheckin(db, s.ctx, id, { ...titular(s), dados_ok: b.dados === 'sim', convenio_ok: b.convenio === 'sim',
    documentos_ok: b.documentos === 'sim', observacao: b.observacao });
}

export const atrasoSchema = z.object({ minutos: z.coerce.number().int().min(1).max(240) });
export async function avisarAtraso(db: Db, s: Sessao, id: string, b: z.infer<typeof atrasoSchema>) {
  await doPaciente(db, s, id);
  return avisoAtraso.avisar(db, s.ctx, id, { ...titular(s), minutos: b.minutos });
}
export const preparoSchema = z.object({ resposta: z.enum(['confirmado', 'nao_fez', 'duvida']) });
export async function responderPreparo(db: Db, s: Sessao, id: string, b: z.infer<typeof preparoSchema>) {
  await doPaciente(db, s, id);
  return preparoConf.responder(db, s.ctx, id, { ...titular(s), resposta: b.resposta });
}

export async function cancelar(db: Db, s: Sessao, id: string, b: z.infer<typeof cancelarSchema>) {
  await doPaciente(db, s, id);
  return cancelAppointment(db, s.ctx, id, { ...titular(s), motivo: `Pelo portal do paciente: ${b.motivo}` });
}

export async function consentir(db: Db, s: Sessao, b: z.infer<typeof consentSchema>) {
  return lgpd.registrarConsentimento(db, s.ctx, s.paciente.prontuario,
    { finalidade: b.finalidade, concedido: b.concedido === 'sim', canal: 'site', observacao: 'Pelo portal do paciente' });
}

export async function pedir(db: Db, s: Sessao, b: z.infer<typeof pedidoSchema>) {
  return lgpd.registrarPedido(db, s.ctx, {
    prontuario: s.paciente.prontuario, tipo: b.tipo, canal: 'site', solicitante: { nome: s.paciente.nome, vinculo: 'titular' },
    identidade_conferida: false, identidade_obs: 'Portal do paciente: link pessoal e data de nascimento', detalhes: b.detalhes,
  });
}
