/**
 * Painel de chamada (ADR-099).
 *  - Chegada: a recepção gera a senha do dia para um agendamento de hoje (agendado ou confirmado): N012, ou P013 no
 *    atendimento prioritário (Lei 10.048/2000: pessoa com deficiência, idoso de 60 anos ou mais, gestante, lactante,
 *    pessoa com criança de colo e obeso; Estatuto da Pessoa Idosa, art. 3º, § 2º: maiores de 80 anos antes dos demais
 *    idosos). A idade vem do cadastro; os outros motivos a recepção marca.
 *  - Chamar o próximo de uma sala: prioridade (80+, depois os prioritários), depois o horário marcado, depois a chegada.
 *    Rechamar conta as chamadas; quem não aparece fica "ausente" e pode voltar à fila.
 *  - Iniciar o atendimento põe o agendamento em atendimento (as regras da agenda continuam valendo).
 *  - A TV abre /painel/<token> sem login e sem script (atualiza sozinha): senha, sala e, se o painel permitir, o primeiro
 *    nome e a inicial do sobrenome. Painel criado e revogado pelo admin; o token só aparece na criação.
 *  - Espera: da chegada à primeira chamada, por sala, no dia.
 *  - Chegada pelo portal (ADR-104): a TV com a chegada ligada mostra um QR e um código de 6 letras, derivados do painel
 *    (hash do token) e da hora: mudam a cada 5 minutos e valem por 15. O paciente lê o QR (ou digita o código) no portal
 *    e recebe a senha de um agendamento de hoje, de 2 h antes do horário até o fim previsto. Prioridade só pela idade; os
 *    outros motivos a recepção marca na senha.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { changeStatus } from './appointments.js';
import { diaIso } from './atestados.js';
import { avisarVez } from './filaAvisos.js';
import { doPaciente } from './filaVirtual.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

export const MOTIVOS = {
  idoso_80: 'Pessoa idosa com 80 anos ou mais', idoso_60: 'Pessoa idosa (60 anos ou mais)', gestante: 'Gestante', lactante: 'Lactante',
  crianca_colo: 'Pessoa com criança de colo', deficiencia: 'Pessoa com deficiência (inclui TEA)', obesidade: 'Pessoa obesa',
} as const;
type Motivo = keyof typeof MOTIVOS;
export const SITUACOES = ['aguardando', 'chamado', 'em_atendimento', 'ausente', 'cancelado'] as const;
/** Chamadas que aparecem na TV: as das últimas 3 horas; a mais recente pisca por 30 s. */
export const TV_HORAS = 3;
/** Espera longa (ADR-559): minutos sem configuração. */
export const ESPERA_PADRAO_MIN = 30;
/** Chegada pelo portal: o código muda a cada JANELA_MIN e vale nas JANELAS últimas; dá senha de ANTES_MIN antes do horário até o fim previsto. */
export const CHEGADA = { JANELA_MIN: 5, JANELAS: 3, ANTES_MIN: 120 } as const;
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const uuid = z.string().uuid();
export const chegadaSchema = z.object({
  protocolo: z.string().trim().min(3).max(40),
  prioridade: z.enum(['gestante', 'lactante', 'crianca_colo', 'deficiencia', 'obesidade']).optional(),
}).strict();
export const filaSchema = z.object({ sala_id: uuid.optional(), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
export const proximoSchema = z.object({ sala_id: uuid }).strict();
export const chamarSchema = z.object({ sala_id: uuid.optional() }).strict();
export const cancelarSchema = z.object({ motivo: z.string().trim().min(3).max(200) });
export const painelSchema = z.object({
  nome: z.string().trim().min(2).max(80),
  salas: z.array(uuid).max(50).default([]),
  mostrar_nome: z.boolean().default(false),
  chegada_pelo_portal: z.boolean().default(false),
  voz: z.boolean().default(false),   // a TV fala a senha (ADR-557)
}).strict();
export const painelChegadaSchema = z.object({ ativo: z.boolean() }).strict();
const MOTIVOS_RECEPCAO = ['gestante', 'lactante', 'crianca_colo', 'deficiencia', 'obesidade'] as const;
export const prioridadeSchema = z.object({ prioridade: z.enum(MOTIVOS_RECEPCAO) }).strict();
export const chegadaPortalSchema = z.object({
  codigo: z.string().trim().toUpperCase().transform((c) => c.replace(/[^A-Z0-9]/g, '')).pipe(z.string().regex(/^[A-HJ-NP-Z2-9]{6}$/, 'código de 6 letras')),
  agendamento_id: uuid,
});   // sem strict: o formulário do portal manda também o csrf

const idade = (nasc: string | null, hoje: string) => {
  if (!nasc) return null;
  const [a, m, d] = nasc.split('-').map(Number), [ha, hm, hd] = hoje.split('-').map(Number);
  return ha - a - (hm < m || (hm === m && hd < d) ? 1 : 0);
};
/** "Maria Aparecida da Silva" → "Maria S." (TV, quando o painel mostra nome). */
export const nomeTv = (nome: string) => {
  const p = nome.trim().split(/\s+/).filter((x) => !/^(da|de|do|das|dos|e)$/i.test(x));
  return p.length > 1 ? `${p[0]} ${p[p.length - 1][0].toUpperCase()}.` : p[0];
};

const SQL = `SELECT q.*, p.name AS paciente, p.medical_record, a.protocol, a.start_at, a.status AS ag_status, a.professional_id AS ag_profissional_id, pr.name AS procedimento,
                    r.name AS sala, cr.name AS sala_chamada, dk.name AS guiche, cx.name AS caixa
               FROM queue_tickets q JOIN patients p ON p.id = q.patient_id JOIN appointments a ON a.id = q.appointment_id
               JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms r ON r.id = q.room_id LEFT JOIN rooms cr ON cr.id = q.called_room_id
               LEFT JOIN reception_desks dk ON dk.id = q.desk_id LEFT JOIN cash_registers cx ON cx.id = q.cashier_register_id`;
const minutos = (de: Date | string | null, ate: Date | string | null) => (de && ate ? Math.max(0, Math.round((new Date(ate).getTime() - new Date(de).getTime()) / 60_000)) : null);
const view = (q: any) => ({
  id: q.id as string, senha: q.code as string, dia: q.day as string,
  situacao: (q.status === 'em_atendimento' && q.ag_status === 'realizado' ? 'concluido' : q.status) as (typeof SITUACOES)[number] | 'concluido',
  prioridade: q.priority as number, motivo_prioridade: q.priority_reason as Motivo | null,
  paciente: { nome: q.paciente as string, prontuario: q.medical_record as string },
  agendamento: { id: q.appointment_id as string, protocolo: q.protocol as string, inicio: q.start_at as Date, situacao: q.ag_status as string, procedimento: q.procedimento as string, profissional_id: q.ag_profissional_id as string | null },
  sala: { id: q.room_id as string, nome: q.sala as string },
  chamada: q.called_at ? { em: q.called_at as Date, primeira_em: q.first_called_at as Date, sala: q.sala_chamada as string, vezes: q.call_count as number, por: q.called_by as string } : null,
  transferencias: q.transfer_count as number, aviso_de_vez_em: q.turn_notified_at as Date | null,
  ausente_automatico: q.auto_absent as boolean, fila_encerrada: q.day_closed as boolean,
  // chamada assistida (ADR-599), volta à sala (ADR-600) e desistência (ADR-603)
  assistida: q.assisted_need ? { tipo: q.assisted_need as string, obs: (q.assisted_note ?? null) as string | null } : null,
  volta: q.return_count ? { vezes: q.return_count as number, em: q.returned_at as Date, motivo: q.return_reason as string } : null,
  desistencia: q.gave_up ? { motivo: q.give_up_reason as string } : null,
  caixa: q.cashier_called_at ? { nome: (q.caixa ?? null) as string | null, chamado_em: q.cashier_called_at as Date, vezes: q.cashier_call_count as number } : null,
  chegada_em: q.arrived_at as Date, chegada_por: q.checkin_channel as 'recepcao' | 'portal' | 'totem', sem_agendamento: q.walk_in as boolean, impressa: q.printed_count as number, inicio_atendimento_em: q.served_at as Date | null,
  espera_min: minutos(q.arrived_at, q.first_called_at ?? (q.status === 'aguardando' ? new Date() : q.served_at)),
  cancelamento: q.cancelled_at ? { em: q.cancelled_at, por: q.cancelled_by, motivo: q.cancel_reason } : null,
  // etapa do guichê (ADR-575): a mesma senha passa antes pelo guichê; só depois de liberada vai para a sala
  guiche: q.desk_stage ? { etapa: q.desk_stage as 'guiche' | 'chamado' | 'liberado', nome: (q.guiche ?? null) as string | null,
    chamado_em: q.desk_called_at as Date | null, vezes: q.desk_call_count as number, liberado_em: q.desk_released_at as Date | null,
    espera_min: minutos(q.arrived_at, q.desk_first_called_at ?? (q.desk_stage === 'guiche' ? new Date() : q.desk_released_at)) } : null,
});
export type Senha = ReturnType<typeof view>;

export async function ver(db: Db, id: string) {
  const { rows: [q] } = await db.query(`${SQL} WHERE q.id = $1`, [id]);
  if (!q) throw notFound('Senha');
  return view(q);
}

// ---------------------------------------------------------------- chegada
export async function chegada(db: Db, ctx: Ctx, b: z.infer<typeof chegadaSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.status, a.start_at, a.room_id, a.patient_id, p.birth_date
       FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.protocol = $1`, [b.protocolo]);
  if (!a) throw notFound('Agendamento');
  const hoje = diaIso(new Date(), ctx.timezone);
  if (diaIso(a.start_at, ctx.timezone) !== hoje) throw new AppError(422, 'NAO_E_HOJE', 'A senha é para um agendamento de hoje');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(422, 'AGENDAMENTO_INATIVO', `O agendamento está "${a.status}"`);
  const q = await gerarSenha(db, ctx, a, hoje, b.prioridade ?? null, 'recepcao');
  return ver(db, q);
}

/** Motivo e peso da prioridade: 80+ pela idade (2); o motivo marcado ou 60+ (1); senão 0. */
const motivoDe = (nasc: string | null, hoje: string, marcado: Motivo | null): Motivo | null => {
  const anos = idade(nasc, hoje);
  return anos !== null && anos >= 80 ? 'idoso_80' : marcado ?? (anos !== null && anos >= 60 ? 'idoso_60' : null);
};
const pesoDe = (m: Motivo | null) => (m === 'idoso_80' ? 2 : m ? 1 : 0);

/** Gera a senha do dia (recepção, portal ou totem da recepção, ADR-546). */
export async function gerarSenha(db: Db, ctx: Ctx, a: any, hoje: string, marcado: Motivo | null, canal: 'recepcao' | 'portal' | 'totem') {
  const { rows: [ja] } = await db.query(`SELECT code FROM queue_tickets WHERE appointment_id = $1 AND status <> 'cancelado'`, [a.id]);
  if (ja) throw new AppError(409, 'JA_TEM_SENHA', `O paciente já tem a senha ${ja.code}`);
  if ((await db.query(`SELECT 1 FROM queue_day_closures WHERE day = $1`, [hoje])).rowCount)   // ADR-586
    throw new AppError(409, 'FILA_ENCERRADA', 'A fila de hoje já foi encerrada');
  const motivo = motivoDe(a.birth_date, hoje, marcado), prioridade = pesoDe(motivo);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('senha:' || $1 || ':' || $2))`, [ctx.tenantId, hoje]);
  const { rows: [n] } = await db.query(`SELECT coalesce(max(seq), 0) + 1 AS n FROM queue_tickets WHERE day = $1`, [hoje]);
  if (n.n > 9999) throw new AppError(422, 'LIMITE_DE_SENHAS', 'Limite de senhas do dia');
  const code = `${prioridade ? 'P' : 'N'}${String(n.n).padStart(3, '0')}`;
  const guiche = await guicheLigado(db);
  const { rows: [q] } = await db.query(
    `INSERT INTO queue_tickets (tenant_id, day, seq, code, appointment_id, patient_id, room_id, priority, priority_reason, checked_in_by, checkin_channel, desk_stage)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, hoje, n.n, code, a.id, a.patient_id, a.room_id, prioridade, motivo, canal === 'portal' ? `${ctx.actorName} (portal do paciente)` : canal === 'totem' ? `${ctx.actorName} (totem)` : ator(ctx), canal,
     guiche ? 'guiche' : null]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: q.id, action: 'chegada', newStatus: 'aguardando',
    diff: { senha: code, protocolo: a.protocol, prioridade: motivo, canal } });
  await senhaPeloWhatsapp(db, ctx, q.id);   // ADR-598
  return q.id as string;
}

/** Senha pelo WhatsApp (ADR-598): com a regra ligada e o telefone no cadastro, a senha e o link de acompanhamento saem pelo LigaZap. */
async function senhaPeloWhatsapp(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT whatsapp_ticket FROM queue_rules`);
  if (!r?.whatsapp_ticket) return;
  const { rows: [q] } = await db.query(
    `SELECT q.code, r.name AS sala, p.name, p.phone_whatsapp AS tel FROM queue_tickets q JOIN rooms r ON r.id = q.room_id JOIN patients p ON p.id = q.patient_id
      WHERE q.id = $1`, [id]);
  if (!q?.tel) return;
  const base = process.env.PUBLIC_BASE_URL?.replace(/\/$/, '');
  const link = base ? `${base}/senha/${await codigoPublico(db, id)}` : null;
  const mensagem = `Olá, ${String(q.name).trim().split(/\s+/)[0]}! Sua senha é ${q.code} (${q.sala}). Aguarde a chamada na TV.`
    + (link ? ` Acompanhe a sua vez pelo celular: ${link}` : '');
  await enqueue(db, ctx.tenantId, 'queue.ticket_issued', { senha: { id, codigo: q.code, sala: q.sala, link }, paciente: { nome: q.name, telefone: q.tel },
    mensagem_whatsapp: mensagem });
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: 'senha_whatsapp', diff: { senha: q.code } });
}

/** A recepção marca o motivo de prioridade (Lei 10.048) numa senha que ainda espera; a de 80+ continua na frente. */
export async function definirPrioridade(db: Db, ctx: Ctx, id: string, b: z.infer<typeof prioridadeSchema>) {
  const { rows: [q] } = await db.query(`SELECT status, priority_reason, code FROM queue_tickets WHERE id = $1 FOR UPDATE`, [id]);
  if (!q) throw notFound('Senha');
  if (!['aguardando', 'ausente'].includes(q.status)) throw new AppError(409, 'TRANSICAO_INVALIDA', `A senha está "${q.status}"`);
  if (q.priority_reason === 'idoso_80') throw new AppError(409, 'JA_PRIORITARIO', 'A senha já tem a prioridade máxima (80 anos ou mais)');
  // a letra (N/P) é a do momento da chegada: o número não muda, só a ordem
  await db.query(`UPDATE queue_tickets SET priority = 1, priority_reason = $2 WHERE id = $1`, [id, b.prioridade]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: 'prioridade', diff: { senha: q.code, de: q.priority_reason, para: b.prioridade } });
  return ver(db, id);
}

// ---------------------------------------------------------------- fila e chamada
export async function fila(db: Db, ctx: Ctx, q: z.infer<typeof filaSchema>) {
  const dia = q.data ?? diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(
    `${SQL} WHERE q.day = $1 AND in_branch(a.branch_id) AND ($2::uuid IS NULL OR q.room_id = $2 OR q.called_room_id = $2)
      ORDER BY CASE q.status WHEN 'chamado' THEN 0 WHEN 'aguardando' THEN 1 WHEN 'em_atendimento' THEN 2 WHEN 'ausente' THEN 3 ELSE 4 END,
               q.returned_at IS NOT NULL DESC, q.priority DESC, a.start_at, q.arrived_at LIMIT 500`, [dia, q.sala_id ?? null]);
  // espera longa (ADR-559): limite da sala ou o padrão do hospital (30 min sem configuração)
  const { rows: lim } = await db.query(`SELECT room_id, minutes FROM queue_wait_limits WHERE minutes IS NOT NULL`);
  const padrao = lim.find((l: any) => !l.room_id)?.minutes ?? ESPERA_PADRAO_MIN;
  const limiteDe = (sala: string) => lim.find((l: any) => l.room_id === sala)?.minutes ?? padrao;
  const senhas = rows.map(view).map((x) => {
    const limite = limiteDe(x.sala.id);
    return { ...x, limite_espera_min: limite, espera_longa: x.situacao === 'aguardando' && (x.espera_min ?? 0) >= limite };
  });
  const esperas = senhas.filter((s) => s.chamada).map((s) => s.espera_min!).sort((x, y) => x - y);
  return {
    dia, senhas,
    resumo: {
      aguardando: senhas.filter((s) => s.situacao === 'aguardando').length,
      no_guiche: senhas.filter((s) => s.situacao === 'aguardando' && ['guiche', 'chamado'].includes(s.guiche?.etapa ?? '')).length,
      chamados: senhas.filter((s) => s.situacao === 'chamado').length,
      em_atendimento: senhas.filter((s) => s.situacao === 'em_atendimento').length,
      ausentes: senhas.filter((s) => s.situacao === 'ausente').length,
      esperas_longas: senhas.filter((s) => s.espera_longa).length, limite_padrao_min: padrao,
      espera_media_min: esperas.length ? Math.round(esperas.reduce((x, y) => x + y, 0) / esperas.length) : null,
      espera_mediana_min: esperas.length ? esperas[Math.floor((esperas.length - 1) / 2)] : null,
      espera_maxima_min: esperas.length ? esperas[esperas.length - 1] : null,
    },
  };
}

async function sala(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, name, active FROM rooms WHERE id = $1`, [id]);
  if (!r || !r.active) throw notFound('Sala');
  return r as { id: string; name: string };
}

export async function chamar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof chamarSchema>) {
  const { rows: [q] } = await db.query(`SELECT * FROM queue_tickets WHERE id = $1 FOR UPDATE`, [id]);
  if (!q) throw notFound('Senha');
  if (!['aguardando', 'chamado', 'ausente'].includes(q.status)) throw new AppError(409, 'TRANSICAO_INVALIDA', `A senha está "${q.status}"`);
  if (q.day !== diaIso(new Date(), ctx.timezone)) throw new AppError(409, 'SENHA_DE_OUTRO_DIA', 'A senha é de outro dia');
  noGuiche(q);
  // ausente automático (ADR-587): a senha já chamada o limite de vezes não é chamada de novo; vira ausente
  if (q.status === 'chamado') {
    const lim = await limiteChamadas(db);
    if (lim && q.call_count >= lim) { await marcarAusenteAuto(db, ctx, q.id, q.call_count); return ver(db, id); }
  }
  const s = await sala(db, b.sala_id ?? q.room_id);
  await db.query(
    `UPDATE queue_tickets SET status = 'chamado', called_at = now(), first_called_at = coalesce(first_called_at, now()), called_by = $2,
            called_room_id = $3, call_count = call_count + 1 WHERE id = $1`, [id, ator(ctx), s.id]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: q.status === 'chamado' ? 'rechamada' : 'chamada', oldStatus: q.status, newStatus: 'chamado',
    diff: { sala: s.name, vez: q.call_count + 1 } });
  if (q.status !== 'chamado') await avisarVez(db, ctx, q.room_id);   // ADR-581: a fila andou
  return ver(db, id);
}

/** Próximo da sala: prioridade (80+, depois os prioritários), depois o horário marcado, depois a chegada. */
export async function proximo(db: Db, ctx: Ctx, b: z.infer<typeof proximoSchema>) {
  const s = await sala(db, b.sala_id);
  // ausente automático (ADR-587): ao chamar o próximo, quem já foi chamado o limite de vezes nesta sala e não veio fica ausente
  const lim = await limiteChamadas(db);
  if (lim) {
    const { rows: pend } = await db.query(
      `SELECT id, call_count FROM queue_tickets WHERE day = $1 AND called_room_id = $2 AND status = 'chamado' AND call_count >= $3 FOR UPDATE`,
      [diaIso(new Date(), ctx.timezone), s.id, lim]);
    for (const x of pend as any[]) await marcarAusenteAuto(db, ctx, x.id, x.call_count);
  }
  const { rows: [q] } = await db.query(
    `SELECT q.id FROM queue_tickets q JOIN appointments a ON a.id = q.appointment_id
      WHERE q.day = $1 AND q.room_id = $2 AND q.status = 'aguardando' AND (q.desk_stage IS NULL OR q.desk_stage = 'liberado')
      ORDER BY q.returned_at IS NOT NULL DESC, q.priority DESC, a.start_at, q.arrived_at LIMIT 1 FOR UPDATE OF q SKIP LOCKED`, [diaIso(new Date(), ctx.timezone), s.id]);
  if (!q) throw new AppError(404, 'FILA_VAZIA', `Ninguém aguardando para ${s.name}`);
  return chamar(db, ctx, q.id, { sala_id: s.id });
}

export async function iniciar(db: Db, ctx: Ctx, id: string) {
  const { rows: [q] } = await db.query(`SELECT q.*, a.status AS ag_status FROM queue_tickets q JOIN appointments a ON a.id = q.appointment_id WHERE q.id = $1 FOR UPDATE OF q`, [id]);
  if (!q) throw notFound('Senha');
  if (!['aguardando', 'chamado'].includes(q.status)) throw new AppError(409, 'TRANSICAO_INVALIDA', `A senha está "${q.status}"`);
  noGuiche(q);
  if (['agendado', 'confirmado'].includes(q.ag_status)) await changeStatus(db, ctx, q.appointment_id, { status: 'em_atendimento' } as any);
  await db.query(`UPDATE queue_tickets SET status = 'em_atendimento', served_at = now() WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: 'inicio', oldStatus: q.status, newStatus: 'em_atendimento' });
  return ver(db, id);
}

// Consultório ágil (ADR-660): a partir da fila, o médico abre a ficha do paciente num passo.
// Se a senha está "chamado", inicia o atendimento (auditado como 'inicio', igual ao start);
// se o paciente já está em atendimento (ou concluído), apenas devolve os dados para reabrir a ficha.
// Valida o prontuário antes de iniciar, para não mudar a situação de um paciente sem prontuário.
export async function abrir(db: Db, ctx: Ctx, id: string) {
  const s = await ver(db, id);
  if (!s.paciente.prontuario) throw new AppError(422, 'SEM_PRONTUARIO', 'O paciente ainda não tem prontuário');
  if (s.situacao === 'chamado') return iniciar(db, ctx, id);
  if (['em_atendimento', 'concluido'].includes(s.situacao)) return s;
  throw new AppError(409, 'CHAME_ANTES', 'Chame o paciente antes de abrir a ficha');
}

export async function limiteChamadas(db: Db) {
  const { rows: [r] } = await db.query(`SELECT auto_absent_calls FROM queue_rules`);
  return (r?.auto_absent_calls ?? null) as number | null;
}
async function marcarAusenteAuto(db: Db, ctx: Ctx, id: string, vezes: number) {
  await db.query(`UPDATE queue_tickets SET status = 'ausente', auto_absent = true WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: 'ausente_automatico', oldStatus: 'chamado', newStatus: 'ausente', diff: { chamadas: vezes } });
}

/** A senha que ainda está no guichê (ADR-575) não vai para a sala. */
const noGuiche = (q: any) => {
  if (q.desk_stage === 'guiche' || q.desk_stage === 'chamado')
    throw new AppError(409, 'NO_GUICHE', `A senha ${q.code} ainda está no guichê: libere no guichê antes de chamar para a sala`);
};
export async function guicheLigado(db: Db) {
  const { rows: [g] } = await db.query(`SELECT enabled FROM reception_desk_settings`);
  return !!g?.enabled;
}
async function guicheAtivo(db: Db, id: string) {
  const { rows: [g] } = await db.query(`SELECT id, name FROM reception_desks WHERE id = $1 AND active`, [id]);
  if (!g) throw notFound('Guichê');
  if ((await db.query(`SELECT 1 FROM reception_desk_pauses WHERE desk_id = $1 AND ended_at IS NULL`, [id])).rowCount)   // ADR-590
    throw new AppError(409, 'GUICHE_EM_PAUSA', `${g.name} está em pausa: retome antes de chamar`);
  return g as { id: string; name: string };
}
export const guicheSchema = z.object({ guiche_id: uuid }).strict();
/** O guichê chama a senha (ou rechama). */
export async function chamarGuiche(db: Db, ctx: Ctx, id: string, b: z.infer<typeof guicheSchema>) {
  const { rows: [q] } = await db.query(`SELECT * FROM queue_tickets WHERE id = $1 FOR UPDATE`, [id]);
  if (!q) throw notFound('Senha');
  if (!['guiche', 'chamado'].includes(q.desk_stage ?? '') || q.status !== 'aguardando')
    throw new AppError(409, 'TRANSICAO_INVALIDA', 'A senha não está aguardando o guichê');
  if (q.day !== diaIso(new Date(), ctx.timezone)) throw new AppError(409, 'SENHA_DE_OUTRO_DIA', 'A senha é de outro dia');
  const g = await guicheAtivo(db, b.guiche_id);
  await db.query(`UPDATE queue_tickets SET desk_stage = 'chamado', desk_id = $2, desk_called_at = now(), desk_first_called_at = coalesce(desk_first_called_at, now()),
                         desk_call_count = desk_call_count + 1, desk_called_by = $3 WHERE id = $1`, [id, g.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: q.desk_stage === 'chamado' ? 'rechamada_guiche' : 'chamada_guiche', diff: { guiche: g.name, vez: q.desk_call_count + 1 } });
  return ver(db, id);
}
/** Próximo do guichê: prioridade e depois a chegada (o horário marcado conta na sala). */
export async function proximoGuiche(db: Db, ctx: Ctx, b: z.infer<typeof guicheSchema>) {
  const g = await guicheAtivo(db, b.guiche_id);
  const { rows: [q] } = await db.query(
    `SELECT id FROM queue_tickets WHERE day = $1 AND status = 'aguardando' AND desk_stage = 'guiche'
      ORDER BY priority DESC, arrived_at LIMIT 1 FOR UPDATE SKIP LOCKED`, [diaIso(new Date(), ctx.timezone)]);
  if (!q) throw new AppError(404, 'FILA_VAZIA', `Ninguém aguardando o guichê (${g.name})`);
  return chamarGuiche(db, ctx, q.id, b);
}
/** O guichê termina: a senha entra na fila da sala, com a mesma posição de prioridade. */
export async function liberarGuiche(db: Db, ctx: Ctx, id: string) {
  const { rows: [q] } = await db.query(`SELECT * FROM queue_tickets WHERE id = $1 FOR UPDATE`, [id]);
  if (!q) throw notFound('Senha');
  if (!['guiche', 'chamado'].includes(q.desk_stage ?? '') || q.status !== 'aguardando')
    throw new AppError(409, 'TRANSICAO_INVALIDA', 'A senha não está no guichê');
  await db.query(`UPDATE queue_tickets SET desk_stage = 'liberado', desk_released_at = now(), desk_released_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: 'liberada_guiche', diff: { senha: q.code } });
  await avisarVez(db, ctx, q.room_id);
  return ver(db, id);
}

/** Transferir a senha que espera para outra sala (ADR-579): mantém a chegada e a prioridade; o agendamento não muda. */
export const transferirSchema = z.object({ sala_id: uuid, motivo: z.string().trim().min(3).max(200) }).strict();
export async function transferir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof transferirSchema>) {
  const { rows: [q] } = await db.query(`SELECT q.*, r.name AS sala FROM queue_tickets q JOIN rooms r ON r.id = q.room_id WHERE q.id = $1 FOR UPDATE OF q`, [id]);
  if (!q) throw notFound('Senha');
  if (!['aguardando', 'ausente'].includes(q.status)) throw new AppError(409, 'TRANSICAO_INVALIDA', `A senha está "${q.status}": só a que espera muda de sala`);
  if (q.day !== diaIso(new Date(), ctx.timezone)) throw new AppError(409, 'SENHA_DE_OUTRO_DIA', 'A senha é de outro dia');
  const s = await sala(db, b.sala_id);
  if (s.id === q.room_id) throw new AppError(422, 'MESMA_SALA', `A senha já é da sala ${s.name}`);
  await db.query(`UPDATE queue_tickets SET room_id = $2, transfer_count = transfer_count + 1, turn_notified_at = NULL WHERE id = $1`, [id, s.id]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: 'transferencia', reason: b.motivo, diff: { senha: q.code, de: q.sala, para: s.name } });
  await avisarVez(db, ctx, s.id);
  return ver(db, id);
}

async function mudar(db: Db, ctx: Ctx, id: string, de: string[], para: string, acao: string, motivo?: string) {
  const { rows: [q] } = await db.query(`SELECT status FROM queue_tickets WHERE id = $1 FOR UPDATE`, [id]);
  if (!q) throw notFound('Senha');
  if (!de.includes(q.status)) throw new AppError(409, 'TRANSICAO_INVALIDA', `A senha está "${q.status}"`);
  if (para === 'cancelado') await db.query(`UPDATE queue_tickets SET status = 'cancelado', cancelled_at = now(), cancelled_by = $2, cancel_reason = $3 WHERE id = $1`, [id, ator(ctx), motivo]);
  else await db.query(`UPDATE queue_tickets SET status = $2, auto_absent = (auto_absent AND $2 = 'ausente') WHERE id = $1`, [id, para]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: acao, oldStatus: q.status, newStatus: para, reason: motivo });
  return ver(db, id);
}
export const ausente = (db: Db, ctx: Ctx, id: string) => mudar(db, ctx, id, ['chamado'], 'ausente', 'ausente');
export const voltar = (db: Db, ctx: Ctx, id: string) => mudar(db, ctx, id, ['ausente'], 'aguardando', 'volta_a_fila');
export const cancelar = (db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) =>
  mudar(db, ctx, id, ['aguardando', 'chamado', 'ausente'], 'cancelado', 'cancelamento', b.motivo);

/** A senha de hoje do paciente (portal). */
export async function doPacienteHoje(db: Db, ctx: Ctx, patientId: string) {
  const { rows } = await db.query(`${SQL} WHERE q.patient_id = $1 AND q.day = $2 AND q.status <> 'cancelado' ORDER BY q.seq`,
    [patientId, diaIso(new Date(), ctx.timezone)]);
  return rows.map(view);
}

// ---------------------------------------------------------------- painéis de TV
const painelView = (p: any) => ({ id: p.id as string, nome: p.name as string, salas: p.room_ids as string[], mostrar_nome: p.show_name as boolean,
  chegada_pelo_portal: p.self_checkin as boolean, voz: p.voice as boolean, mostrar_espera: p.show_wait as boolean,
  criado_por: p.created_by as string, criado_em: p.created_at as Date, revogado: p.revoked_at ? { em: p.revoked_at, por: p.revoked_by } : null });
export async function paineis(db: Db) {
  const { rows } = await db.query(`SELECT * FROM call_panels ORDER BY revoked_at NULLS FIRST, created_at DESC LIMIT 100`);
  return { paineis: rows.map(painelView) };
}
export async function criarPainel(db: Db, ctx: Ctx, b: z.infer<typeof painelSchema>, base: string) {
  if (b.salas.length) {
    const { rows: [c] } = await db.query(`SELECT count(*)::int AS n FROM rooms WHERE id = ANY($1::uuid[]) AND active`, [b.salas]);
    if (c.n !== new Set(b.salas).size) throw notFound('Sala');
  }
  const token = randomBytes(24).toString('base64url');
  const { rows: [p] } = await db.query(
    `INSERT INTO call_panels (tenant_id, name, room_ids, show_name, token_hash, created_by, self_checkin, voice) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [ctx.tenantId, b.nome, [...new Set(b.salas)], b.mostrar_nome, sha(token), ator(ctx), b.chegada_pelo_portal, b.voz]);
  await audit(db, ctx, { entity: 'call_panel', entityId: p.id, action: 'inclusao',
    diff: { nome: b.nome, salas: b.salas.length, mostrar_nome: b.mostrar_nome, chegada_pelo_portal: b.chegada_pelo_portal } });
  return { ...painelView(p), link: `${base}/painel/${token}` };
}
export async function revogarPainel(db: Db, ctx: Ctx, id: string) {
  const { rows: [p] } = await db.query(`SELECT revoked_at FROM call_panels WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Painel');
  if (p.revoked_at) throw new AppError(409, 'JA_REVOGADO', 'O painel já foi revogado');
  await db.query(`UPDATE call_panels SET revoked_at = now(), revoked_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'call_panel', entityId: id, action: 'revogacao' });
  const { rows: [r] } = await db.query(`SELECT * FROM call_panels WHERE id = $1`, [id]);
  return painelView(r);
}

/** Liga ou desliga, numa TV, o QR da chegada pelo portal (o link da TV não muda). */
export async function alterarChegada(db: Db, ctx: Ctx, id: string, b: z.infer<typeof painelChegadaSchema>) {
  const { rows: [p] } = await db.query(`SELECT revoked_at, self_checkin FROM call_panels WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Painel');
  if (p.revoked_at) throw new AppError(409, 'JA_REVOGADO', 'O painel foi revogado');
  if (p.self_checkin !== b.ativo) {
    await db.query(`UPDATE call_panels SET self_checkin = $2 WHERE id = $1`, [id, b.ativo]);
    await audit(db, ctx, { entity: 'call_panel', entityId: id, action: b.ativo ? 'chegada_ligada' : 'chegada_desligada' });
  }
  const { rows: [r] } = await db.query(`SELECT * FROM call_panels WHERE id = $1`, [id]);
  return painelView(r);
}

// ---------------------------------------------------------------- chegada pelo portal (ADR-104)
const janela = (t = Date.now()) => Math.floor(t / (CHEGADA.JANELA_MIN * 60_000));
/** Código da janela: 6 letras do HMAC do hash do token do painel (o hash não sai do banco; o token, só na TV). */
export const codigoChegada = (tokenHash: string, w = janela()) => {
  const h = createHmac('sha256', tokenHash).update(`chegada:${w}`).digest();
  return Array.from({ length: 6 }, (_, i) => ALFABETO[h[i] % ALFABETO.length]).join('');
};

/** Os agendamentos de hoje do paciente que aceitam a chegada pelo portal agora (sem senha, de 2 h antes ao fim previsto). */
export async function chegadasPossiveis(db: Db, ctx: Ctx, patientId: string) {
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.end_at, pr.name AS procedimento, r.name AS sala FROM appointments a
       JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms r ON r.id = a.room_id
      WHERE a.patient_id = $1 AND a.status IN ('agendado','confirmado') AND (a.start_at AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date
        AND now() BETWEEN a.start_at - make_interval(mins => $3) AND a.end_at
        AND NOT EXISTS (SELECT 1 FROM queue_tickets q WHERE q.appointment_id = a.id AND q.status <> 'cancelado')
      ORDER BY a.start_at`, [patientId, ctx.timezone, CHEGADA.ANTES_MIN]);
  return rows.map((a: any) => ({ id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date, procedimento: a.procedimento as string, sala: a.sala as string }));
}

/** Há alguma TV com a chegada ligada? (o portal só oferece a chegada se houver) */
export async function chegadaDisponivel(db: Db) {
  const { rows: [r] } = await db.query(`SELECT EXISTS (SELECT 1 FROM call_panels WHERE self_checkin AND revoked_at IS NULL) AS ok`);
  return r.ok as boolean;
}

/** O paciente, no portal, com o código da TV: a senha do agendamento escolhido. */
export async function chegadaPortal(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof chegadaPortalSchema>) {
  const { rows: paineis } = await db.query(`SELECT id, token_hash FROM call_panels WHERE self_checkin AND revoked_at IS NULL`);
  const w = janela(), validos = Array.from({ length: CHEGADA.JANELAS }, (_, i) => w - i);
  const painel = paineis.find((p: any) => validos.some((x) => codigoChegada(p.token_hash, x) === b.codigo));
  if (!painel) throw new AppError(422, 'CODIGO_CHEGADA_INVALIDO', 'Código vencido ou errado: leia de novo o QR da TV do hospital');
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.status, a.start_at, a.end_at, a.room_id, a.patient_id, p.birth_date
       FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = $1 AND a.patient_id = $2 FOR UPDATE OF a`, [b.agendamento_id, patientId]);
  if (!a) throw notFound('Agendamento');
  const hoje = diaIso(new Date(), ctx.timezone);
  if (diaIso(a.start_at, ctx.timezone) !== hoje) throw new AppError(422, 'NAO_E_HOJE', 'A chegada é para um agendamento de hoje');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(422, 'AGENDAMENTO_INATIVO', `O agendamento está "${a.status}"`);
  if (Date.now() < new Date(a.start_at).getTime() - CHEGADA.ANTES_MIN * 60_000)
    throw new AppError(422, 'CEDO_DEMAIS', `A chegada pelo portal abre ${CHEGADA.ANTES_MIN / 60} h antes do horário`);
  if (Date.now() > new Date(a.end_at).getTime()) throw new AppError(422, 'HORARIO_PASSOU', 'O horário do agendamento já passou: fale com a recepção');
  const id = await gerarSenha(db, ctx, a, hoje, null, 'portal');
  return ver(db, id);
}

/** Do token do link ao painel (página pública da TV). */
export async function localizarPainel(db: Db, token: string) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const { rows: [r] } = await db.query(`SELECT * FROM call_panel_lookup($1)`, [sha(token)]);
  return (r ?? null) as { panel_id: string; tenant_id: string } | null;
}
/** O que a TV mostra: só a senha, a sala e (se o painel permitir) "Maria S."; nada de procedimento ou prontuário. */
export async function tela(db: Db, panelId: string) {
  const { rows: [p] } = await db.query(
    `SELECT c.*, t.name AS hospital, t.timezone FROM call_panels c JOIN tenants t ON t.id = c.tenant_id WHERE c.id = $1`, [panelId]);
  const hoje = diaIso(new Date(), p.timezone);
  const { rows } = await db.query(
    `SELECT q.code, q.called_at, q.call_count, pt.name, cr.name AS sala FROM queue_tickets q JOIN patients pt ON pt.id = q.patient_id
       JOIN rooms cr ON cr.id = q.called_room_id
      WHERE q.day = $1 AND q.status = 'chamado' AND q.called_at > now() - make_interval(hours => $2)
        AND (cardinality($3::uuid[]) = 0 OR q.called_room_id = ANY($3::uuid[]))
      ORDER BY q.called_at DESC LIMIT 7`, [hoje, TV_HORAS, p.room_ids]);
  // guichê (ADR-575): as chamadas do guichê aparecem nos painéis sem filtro de sala
  if (!p.room_ids?.length) {
    const { rows: gs } = await db.query(
      `SELECT q.code, q.desk_called_at AS called_at, q.desk_call_count AS call_count, pt.name, dk.name AS sala FROM queue_tickets q
         JOIN patients pt ON pt.id = q.patient_id JOIN reception_desks dk ON dk.id = q.desk_id
        WHERE q.day = $1 AND q.status = 'aguardando' AND q.desk_stage = 'chamado' AND q.desk_called_at > now() - make_interval(hours => $2)
        ORDER BY q.desk_called_at DESC LIMIT 7`, [hoje, TV_HORAS]);
    rows.push(...gs);
    // caixa (ADR-592): quem é chamado para pagar
    const { rows: cx } = await db.query(
      `SELECT q.code, q.cashier_called_at AS called_at, q.cashier_call_count AS call_count, pt.name, c.name AS sala FROM queue_tickets q
         JOIN patients pt ON pt.id = q.patient_id JOIN cash_registers c ON c.id = q.cashier_register_id
        WHERE q.day = $1 AND q.cashier_called_at > now() - make_interval(hours => $2) ORDER BY q.cashier_called_at DESC LIMIT 7`, [hoje, TV_HORAS]);
    rows.push(...cx);
    rows.sort((x: any, y: any) => new Date(y.called_at).getTime() - new Date(x.called_at).getTime());
    rows.splice(7);
  }
  // atraso do médico (ADR-564): o que a recepção informou hoje
  const { rows: atr } = await db.query(
    `SELECT pf.name, d.minutes FROM professional_delays d JOIN professionals pf ON pf.id = d.professional_id
      WHERE d.day = $1 AND d.cleared_at IS NULL ORDER BY pf.name LIMIT 6`, [hoje]);
  // avisos do hospital no letreiro (ADR-580): os de todos os painéis e os deste, no período
  const { rows: avs } = await db.query(
    `SELECT text FROM panel_notices WHERE active AND $1::date BETWEEN starts_on AND ends_on AND (panel_id IS NULL OR panel_id = $2)
      ORDER BY created_at LIMIT 5`, [hoje, panelId]);
  // espera estimada (ADR-589): por sala, a média da chegada à 1ª chamada das chamadas da última hora
  const { rows: esp } = p.show_wait ? await db.query(
    `SELECT r.name, round(avg(extract(epoch FROM (q.first_called_at - q.arrived_at)) / 60))::int AS min, count(*)::int AS n,
            (SELECT count(*)::int FROM queue_tickets w WHERE w.day = $1 AND w.room_id = r.id AND w.status = 'aguardando') AS aguardando
       FROM queue_tickets q JOIN rooms r ON r.id = q.room_id
      WHERE q.day = $1 AND q.first_called_at > now() - interval '60 minutes' AND (cardinality($2::uuid[]) = 0 OR q.room_id = ANY($2::uuid[]))
      GROUP BY r.id, r.name HAVING count(*) >= 2 ORDER BY r.name LIMIT 8`, [hoje, p.room_ids]) : { rows: [] };
  return {
    espera: esp.filter((e: any) => e.aguardando > 0).map((e: any) => ({ sala: e.name as string, minutos: Math.max(1, e.min as number) })),
    avisos: avs.map((a: any) => a.text as string),
    hospital: p.hospital as string, painel: p.name as string, tz: p.timezone as string, voz: p.voice as boolean,
    atrasos: atr.map((a: any) => ({ profissional: a.name as string, minutos: a.minutes as number })),
    chegada: p.self_checkin && !p.revoked_at ? { codigo: codigoChegada(p.token_hash), muda_a_cada_min: CHEGADA.JANELA_MIN } : null,
    chamadas: rows.map((r: any) => ({ senha: r.code as string, sala: r.sala as string, nome: p.show_name ? nomeTv(r.name) : null,
                                      em: r.called_at as Date, vezes: r.call_count as number })),
  };
}

/** Senha no celular (ADR-588): o código do QR (16 letras e números), criado na primeira impressão. */
export async function codigoPublico(db: Db, id: string) {
  const { rows: [q] } = await db.query(`SELECT public_code FROM queue_tickets WHERE id = $1`, [id]);
  if (q?.public_code) return q.public_code as string;
  const cod = Array.from(randomBytes(16), (b) => ALFABETO[b % 32]).join('');   // 32 símbolos: 80 bits, sem viés
  await db.query(`UPDATE queue_tickets SET public_code = $2 WHERE id = $1 AND public_code IS NULL`, [id, cod]);
  return cod;
}
/** O que a página do celular mostra: senha, local e situação; nada de nome, prontuário ou procedimento. */
export async function senhaNoCelular(db: Db, id: string) {
  const { rows: [q] } = await db.query(
    `SELECT q.code, q.status, q.desk_stage, a.status AS ag_status, r.name AS sala, cr.name AS sala_chamada, dk.name AS guiche, t.name AS hospital, t.timezone
       FROM queue_tickets q JOIN appointments a ON a.id = q.appointment_id JOIN rooms r ON r.id = q.room_id LEFT JOIN rooms cr ON cr.id = q.called_room_id
       LEFT JOIN reception_desks dk ON dk.id = q.desk_id JOIN tenants t ON t.id = q.tenant_id WHERE q.id = $1`, [id]);
  const situacao = q.status === 'em_atendimento' && q.ag_status === 'realizado' ? 'concluido' : q.status as string;
  const etapa = q.status === 'aguardando' && ['guiche', 'chamado'].includes(q.desk_stage ?? '') ? 'guiche' : 'sala';
  const deskChamado = q.status === 'aguardando' && q.desk_stage === 'chamado';
  const pos = q.status === 'aguardando' && etapa === 'sala' ? (await doPaciente(db, { timezone: q.timezone } as Ctx, [id])).get(id) : undefined;
  return { hospital: q.hospital as string, tz: q.timezone as string, senha: q.code as string,
    situacao: deskChamado ? 'chamado' : situacao, etapa,
    local: (deskChamado ? q.guiche : q.status === 'chamado' ? (q.sala_chamada ?? q.sala) : q.sala) as string,
    a_frente: pos?.a_frente ?? null, previsao_min: pos?.previsao_min ?? null };
}
