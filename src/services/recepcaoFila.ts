/**
 * Recepção e fila, leva ADR-557 a 566 (migration 247). Carências (ADR-563) ficam em carencias.ts.
 *  - Chamada por voz (ADR-557): o painel com voz ligada carrega /painel-voz.js, que atualiza a TV sem recarregar e fala
 *    "Senha N 12, Consultório 1" com a voz do navegador (grátis, sem serviço externo).
 *  - Chegada espontânea (ADR-558): quem chega sem agendamento vira um encaixe agora na agenda do médico do dia e já
 *    recebe a senha, num passo só.
 *  - Espera longa (ADR-559): minutos por sala (ou o padrão) a partir dos quais a senha aguardando fica em destaque.
 *  - Senha impressa (ADR-560): ticket de 80 mm; cada impressão conta (a 2ª via aparece como tal).
 *  - Origem do paciente (ADR-562): relatório dos cadastros novos por origem e as indicações mais frequentes.
 *  - Atraso do médico (ADR-564): a recepção informa o atraso do dia; aparece na TV, no portal e numa lista para avisar
 *    cada paciente pelo WhatsApp (envio manual, registrado na ficha).
 *  - Kit da primeira consulta (ADR-565): orientações gerais e por especialidade, no portal, no comprovante e no WhatsApp.
 *  - Pesquisa na saída pelo totem (ADR-566): o totem com pesquisa ligada mostra "Avalie a recepção" com 5 carinhas;
 *    anônima, uma avaliação a cada 3 segundos por totem.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { maskPhone } from '../lib/format.js';
import { audit } from './audit.js';
import { createAppointment } from './appointments.js';
import { gerarSenha, ver as verSenha, codigoPublico } from './chamada.js';
import QRCode from 'qrcode';
import { diaIso } from './atestados.js';
import * as filaVirtual from './filaVirtual.js';
import { ORIGENS } from './patientAdmin.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const uuid = z.string().uuid();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const dataBR = (d: string) => d.slice(0, 10).split('-').reverse().join('/');
const hhmm = (d: Date | string, tz: string) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
const wa = (tel: string | null, texto: string) => (tel ? `https://wa.me/${tel.replace(/\D/g, '')}?text=${encodeURIComponent(texto)}` : null);
const primeiro = (nome: string) => String(nome).trim().split(/\s+/)[0];
const periodo = (max: number) => z.object({ de: dia, ate: dia })
  .refine((q) => q.de <= q.ate && Date.parse(q.ate) - Date.parse(q.de) <= max * 864e5, `Período de até ${max} dias`);

// ------------------------------------------------------------------ chamada por voz (ADR-557)
export const vozSchema = z.object({ ativo: z.boolean() }).strict();
export async function alterarVoz(db: Db, ctx: Ctx, panelId: string, b: z.infer<typeof vozSchema>) {
  const { rows: [p] } = await db.query(`UPDATE call_panels SET voice = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [panelId, b.ativo]);
  if (!p) throw notFound('Painel ativo');
  await audit(db, ctx, { entity: 'call_panel', entityId: panelId, action: b.ativo ? 'voz_ligada' : 'voz_desligada' });
  return { id: panelId, voz: b.ativo };
}
/** O que a TV fala: a letra e o número da senha, o nome (se o painel mostra) e a sala. */
export const falaDaSenha = (senha: string, sala: string, nome: string | null) =>
  `Senha ${senha.charAt(0)} ${Number(senha.slice(1))}${nome ? `, ${nome}` : ''}, ${sala}`;

// ------------------------------------------------------------------ chegada espontânea (ADR-558)
export const espontaneaSchema = z.object({
  paciente_id: uuid,
  procedimento_id: uuid,
  profissional_id: uuid,
  sala_id: uuid,
  convenio_id: uuid.optional(),
  plano_id: uuid.optional(),
  aceita_particular: z.boolean().default(false),
  prioridade: z.enum(['gestante', 'lactante', 'crianca_colo', 'deficiencia', 'obesidade']).optional(),
  motivo: z.string().trim().min(5).max(300).optional(),
}).strict();
export async function chegadaEspontanea(db: Db, ctx: Ctx, b: z.infer<typeof espontaneaSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone);
  // o encaixe entra agora: o próximo múltiplo de 5 minutos (ao menos 1 minuto à frente)
  const inicio = new Date(Math.ceil((Date.now() + 60_000) / 300_000) * 300_000);
  if (diaIso(inicio, ctx.timezone) !== hoje) throw new AppError(422, 'FORA_DO_DIA', 'O dia já acabou: agende para amanhã');
  const { rows: [ja] } = await db.query(
    `SELECT q.code FROM queue_tickets q WHERE q.patient_id = $1 AND q.day = $2 AND q.status IN ('aguardando','chamado')`, [b.paciente_id, hoje]);
  if (ja) throw new AppError(409, 'JA_TEM_SENHA', `O paciente já está na fila com a senha ${ja.code}`);
  const ap = await createAppointment(db, ctx, {
    procedimento_id: b.procedimento_id, inicio: inicio.toISOString(), profissional_id: b.profissional_id, sala_id: b.sala_id,
    subtipo: 'encaixe', encaixe_motivo: `Chegada sem agendamento${b.motivo ? `: ${b.motivo}` : ''}`, paciente: { id: b.paciente_id },
    convenio_id: b.convenio_id, plano_id: b.plano_id, aceita_particular: b.aceita_particular,
  });
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.status, a.start_at, a.room_id, a.patient_id, p.birth_date FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = $1`, [ap.id]);
  const qid = await gerarSenha(db, ctx, a, hoje, b.prioridade ?? null, 'recepcao');
  await db.query(`UPDATE queue_tickets SET walk_in = true WHERE id = $1`, [qid]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: qid, action: 'chegada_espontanea', diff: { protocolo: a.protocol, motivo: b.motivo ?? null } });
  return { agendamento: { id: ap.id as string, protocolo: ap.protocolo as string, inicio: ap.inicio }, senha: await verSenha(db, qid), avisos: ((ap as any).financeiro?.avisos ?? []) as string[] };
}

// ------------------------------------------------------------------ espera longa (ADR-559)
export const limitesSchema = z.object({
  padrao_min: z.number().int().min(5).max(240),
  salas: z.array(z.object({ sala_id: uuid, minutos: z.number().int().min(5).max(240) }).strict()).max(100).default([]),
}).strict();
export async function limitesEspera(db: Db) {
  const { rows } = await db.query(
    `SELECT l.room_id, l.minutes, l.updated_by, l.updated_at, r.name AS sala FROM queue_wait_limits l LEFT JOIN rooms r ON r.id = l.room_id
      WHERE l.minutes IS NOT NULL ORDER BY r.name NULLS FIRST`);
  const p = rows.find((r: any) => !r.room_id);
  return { padrao_min: (p?.minutes ?? 30) as number, configurado: !!p,
    salas: rows.filter((r: any) => r.room_id).map((r: any) => ({ sala_id: r.room_id as string, sala: r.sala as string, minutos: r.minutes as number })),
    atualizado: p ? { em: p.updated_at as Date, por: p.updated_by as string } : null };
}
export async function gravarLimites(db: Db, ctx: Ctx, b: z.infer<typeof limitesSchema>) {
  const ids = [...new Set(b.salas.map((x) => x.sala_id))];
  if (ids.length !== b.salas.length) throw new AppError(422, 'SALA_REPETIDA', 'Cada sala aparece uma vez');
  if (ids.length) {
    const { rows: [c] } = await db.query(`SELECT count(*)::int AS n FROM rooms WHERE id = ANY($1::uuid[])`, [ids]);
    if (c.n !== ids.length) throw notFound('Sala');
  }
  const up = (sala: string | null, min: number | null) => db.query(
    `INSERT INTO queue_wait_limits (tenant_id, room_id, minutes, updated_by) VALUES ($1,$2,$3,$4)
     ON CONFLICT (tenant_id, coalesce(room_id, '00000000-0000-0000-0000-000000000000'::uuid))
     DO UPDATE SET minutes = EXCLUDED.minutes, updated_by = EXCLUDED.updated_by, updated_at = now()`, [ctx.tenantId, sala, min, ator(ctx)]);
  await up(null, b.padrao_min);
  // a sala que saiu da lista volta ao padrão (minutos nulo: o app não apaga)
  await db.query(`UPDATE queue_wait_limits SET minutes = NULL, updated_by = $2, updated_at = now()
                   WHERE room_id IS NOT NULL AND minutes IS NOT NULL AND NOT (room_id = ANY($1::uuid[]))`, [ids, ator(ctx)]);
  for (const x of b.salas) await up(x.sala_id, x.minutos);
  await audit(db, ctx, { entity: 'queue_wait_limit', entityId: ctx.tenantId, action: 'alteracao', diff: { padrao_min: b.padrao_min, salas: b.salas.length } });
  return limitesEspera(db);
}

// ------------------------------------------------------------------ senha impressa (ADR-560)
export async function paginaSenha(db: Db, ctx: Ctx, ticketId: string, base?: string) {
  const s = await verSenha(db, ticketId);
  if (s.situacao === 'cancelado') throw new AppError(409, 'SENHA_CANCELADA', 'A senha foi cancelada');
  const { rows: [q] } = await db.query(`UPDATE queue_tickets SET printed_count = printed_count + 1 WHERE id = $1 RETURNING printed_count`, [ticketId]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: ticketId, action: 'senha_impressa', diff: { senha: s.senha, via: q.printed_count } });
  // posição na fila (ADR-578): a da fila virtual (ADR-195), com a regra ativa e a senha já na fila da sala
  const pos = s.situacao === 'aguardando' ? (await filaVirtual.doPaciente(db, ctx, [ticketId])).get(ticketId) : undefined;
  const posTxt = pos ? `<div class="p"><b>${pos.a_frente === 0 ? 'Você é o próximo' : `${pos.a_frente} ${pos.a_frente === 1 ? 'pessoa' : 'pessoas'} antes de você`}</b>${
    pos.previsao_min ? ` · espera estimada: cerca de ${pos.previsao_min} min` : ''}</div>` : '';
  // senha no celular (ADR-588): QR com o link da própria senha, sem login
  const qr = base && ['aguardando', 'chamado'].includes(s.situacao)
    ? `<div class="qr">${await QRCode.toString(`${base}/senha/${await codigoPublico(db, ticketId)}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' })}</div><div class="p">Acompanhe pelo celular: leia o QR</div>` : '';
  const PRIO: Record<string, string> = { idoso_80: 'Prioridade 80+', idoso_60: 'Prioridade 60+', gestante: 'Prioridade: gestante', lactante: 'Prioridade: lactante',
    crianca_colo: 'Prioridade: criança de colo', deficiencia: 'Prioridade: PcD', obesidade: 'Prioridade: obesidade' };
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Senha ${esc(s.senha)}</title><meta name="robots" content="noindex">
<style>@page{size:80mm auto;margin:3mm}body{font-family:Arial,Helvetica,sans-serif;width:72mm;margin:0 auto;text-align:center;color:#000}
h1{font-size:14px;margin:6px 0 2px}.senha{font-size:54px;font-weight:800;letter-spacing:2px;margin:6px 0}.p{font-size:13px;margin:3px 0}
.via{font-size:12px;font-weight:700;border:1px solid #000;display:inline-block;padding:1px 6px;margin-top:4px}.dica{font-size:11px;color:#444}
hr{border:0;border-top:1px dashed #000;margin:8px 0}.qr svg{width:30mm;height:30mm;display:block;margin:6px auto 0}@media print{.dica{display:none}}</style></head><body>
<p class="dica">Imprima com Ctrl+P na impressora térmica (80 mm).</p>
<h1>${esc(ctx.tenantName)}</h1><div class="p">SENHA</div><div class="senha">${esc(s.senha)}</div>
${s.motivo_prioridade ? `<div class="p"><b>${esc(PRIO[s.motivo_prioridade] ?? 'Prioridade')}</b></div>` : ''}
<div class="p">${esc(s.sala.nome)}</div><div class="p">Horário marcado: ${esc(hhmm(s.agendamento.inicio, ctx.timezone))}</div>
<hr><div class="p">Chegada: ${esc(new Date(s.chegada_em).toLocaleString('pt-BR', { timeZone: ctx.timezone, dateStyle: 'short', timeStyle: 'short' }))}</div>
${posTxt}<div class="p">Aguarde ser chamado pelo painel.</div>${qr}${q.printed_count > 1 ? `<div class="via">${q.printed_count}ª via</div>` : ''}</body></html>`;
}

// ------------------------------------------------------------------ origem do paciente (ADR-562)
export const origemSchema = periodo(366);
export async function relatorioOrigem(db: Db, ctx: Ctx, q: z.infer<typeof origemSchema>) {
  const { rows } = await db.query(
    `SELECT coalesce(pd.origin, 'nao_informado') AS origem, count(*)::int AS cadastros,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = pd.id AND a.status::text = 'realizado'))::int AS atendidos
       FROM patients_data pd
      WHERE pd.merged_into IS NULL AND (pd.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date
      GROUP BY 1 ORDER BY 2 DESC`, [ctx.timezone, q.de, q.ate]);
  const { rows: ind } = await db.query(
    `SELECT pd.origin AS origem, pd.origin_detail AS detalhe, count(*)::int AS n FROM patients_data pd
      WHERE pd.merged_into IS NULL AND pd.origin_detail IS NOT NULL AND (pd.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date
      GROUP BY 1, 2 ORDER BY 3 DESC, 2 LIMIT 15`, [ctx.timezone, q.de, q.ate]);
  const total = rows.reduce((s: number, r: any) => s + r.cadastros, 0);
  const nome = (o: string) => (o === 'nao_informado' ? 'Não informado' : ORIGENS[o as keyof typeof ORIGENS] ?? o);
  return { de: q.de, ate: q.ate, total,
    informados_pct: total ? Math.round((rows.filter((r: any) => r.origem !== 'nao_informado').reduce((s: number, r: any) => s + r.cadastros, 0) / total) * 1000) / 10 : null,
    origens: rows.map((r: any) => ({ origem: r.origem as string, nome: nome(r.origem), cadastros: r.cadastros as number, atendidos: r.atendidos as number,
      pct: total ? Math.round((r.cadastros / total) * 1000) / 10 : 0 })),
    indicacoes: ind.map((r: any) => ({ origem: r.origem as string, nome: nome(r.origem), detalhe: r.detalhe as string, cadastros: r.n as number })) };
}

// ------------------------------------------------------------------ atraso do médico (ADR-564)
export const atrasoSchema = z.object({
  profissional_id: uuid, minutos: z.number().int().min(5).max(300), motivo: z.string().trim().min(3).max(200).optional(),
}).strict();
const atrasoView = (r: any) => ({ id: r.id as string, dia: r.day as string, profissional: { id: r.professional_id as string, nome: r.profissional as string },
  minutos: r.minutes as number, motivo: r.reason as string | null, registrado: { em: r.created_at as Date, por: r.created_by as string },
  atualizado_em: r.updated_at as Date, encerrado: r.cleared_at ? { em: r.cleared_at as Date, por: r.cleared_by as string } : null,
  pacientes: (r.pacientes ?? 0) as number, avisados: (r.avisados ?? 0) as number });
const SQL_ATRASO = `SELECT d.*, pf.name AS profissional,
    (SELECT count(*)::int FROM appointments a WHERE a.professional_id = d.professional_id AND a.status::text IN ('agendado','confirmado')
        AND (a.start_at AT TIME ZONE $1)::date = d.day AND a.end_at > now()) AS pacientes,
    (SELECT count(DISTINCT m.patient_id)::int FROM patient_messages m WHERE m.kind = 'atraso' AND m.sent_at >= d.created_at
        AND m.patient_id IN (SELECT a.patient_id FROM appointments a WHERE a.professional_id = d.professional_id AND (a.start_at AT TIME ZONE $1)::date = d.day)) AS avisados
  FROM professional_delays d JOIN professionals pf ON pf.id = d.professional_id`;
export async function atrasos(db: Db, ctx: Ctx) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(`${SQL_ATRASO} WHERE d.day = $2 ORDER BY d.cleared_at NULLS FIRST, pf.name`, [ctx.timezone, hoje]);
  return { dia: hoje, atrasos: rows.map(atrasoView) };
}
export async function registrarAtraso(db: Db, ctx: Ctx, b: z.infer<typeof atrasoSchema>) {
  const { rows: [pf] } = await db.query(`SELECT id FROM professionals WHERE id = $1 AND active`, [b.profissional_id]);
  if (!pf) throw new AppError(404, 'PROFISSIONAL_NAO_ENCONTRADO', 'Profissional não encontrado');
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows: [d] } = await db.query(
    `INSERT INTO professional_delays (tenant_id, professional_id, day, minutes, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (tenant_id, professional_id, day) WHERE cleared_at IS NULL
     DO UPDATE SET minutes = EXCLUDED.minutes, reason = EXCLUDED.reason, updated_at = now() RETURNING id, (xmax <> 0) AS alterado`,
    [ctx.tenantId, b.profissional_id, hoje, b.minutos, b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'professional_delay', entityId: d.id, action: d.alterado ? 'alteracao' : 'inclusao', diff: { minutos: b.minutos, motivo: b.motivo ?? null } });
  const { rows: [r] } = await db.query(`${SQL_ATRASO} WHERE d.id = $2`, [ctx.timezone, d.id]);
  return atrasoView(r);
}
export async function encerrarAtraso(db: Db, ctx: Ctx, id: string) {
  const { rows: [d] } = await db.query(
    `UPDATE professional_delays SET cleared_at = now(), cleared_by = $2 WHERE id = $1 AND cleared_at IS NULL RETURNING id`, [id, ator(ctx)]);
  if (!d) throw notFound('Atraso em aberto');
  await audit(db, ctx, { entity: 'professional_delay', entityId: id, action: 'encerramento' });
  const { rows: [r] } = await db.query(`${SQL_ATRASO} WHERE d.id = $2`, [ctx.timezone, id]);
  return atrasoView(r);
}
/** Pacientes do dia do médico atrasado, com a mensagem pronta (aviso do atendimento: não depende de consentimento). */
export async function pacientesDoAtraso(db: Db, ctx: Ctx, id: string) {
  const { rows: [d] } = await db.query(`${SQL_ATRASO} WHERE d.id = $2`, [ctx.timezone, id]);
  if (!d) throw notFound('Atraso');
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status, p.id AS patient_id, p.name, p.phone_whatsapp AS tel, c.channel,
            (SELECT max(m.sent_at) FROM patient_messages m WHERE m.patient_id = p.id AND m.kind = 'atraso' AND m.sent_at >= $3) AS avisado_em,
            EXISTS (SELECT 1 FROM queue_tickets q WHERE q.appointment_id = a.id AND q.status <> 'cancelado') AS chegou
       FROM appointments a JOIN patients p ON p.id = a.patient_id LEFT JOIN patient_contact_prefs c ON c.patient_id = p.id
      WHERE a.professional_id = $1 AND (a.start_at AT TIME ZONE $4)::date = $2::date AND a.status::text IN ('agendado','confirmado') AND a.end_at > now()
      ORDER BY a.start_at LIMIT 100`, [d.professional_id, d.day, d.created_at, ctx.timezone]);
  const v = atrasoView(d);
  return { atraso: v, pacientes: rows.map((r: any) => {
    const previsto = new Date(new Date(r.start_at).getTime() + v.minutos * 60_000);
    const texto = `Olá, ${primeiro(r.name)}! Aqui é do ${ctx.tenantName}. ${v.profissional.nome} está com atraso de cerca de ${v.minutos} minutos hoje. `
      + `Seu horário era às ${hhmm(r.start_at, ctx.timezone)}; a previsão passa a ser por volta das ${hhmm(previsto, ctx.timezone)}. Pedimos desculpas pelo transtorno.`;
    return { id: r.patient_id as string, agendamento: { id: r.id as string, protocolo: r.protocol as string, inicio: r.start_at as Date }, nome: r.name as string,
      telefone: maskPhone(r.tel), chegou: r.chegou as boolean, prefere_ligacao: r.channel === 'ligacao', avisado_em: r.avisado_em as Date | null,
      mensagem: texto, whatsapp: wa(r.tel, texto) };
  }) };
}

// ------------------------------------------------------------------ kit da primeira consulta (ADR-565)
export const kitSchema = z.object({
  especialidade_id: uuid.nullable().default(null), texto: z.string().trim().min(10).max(2000), ativo: z.boolean().default(true),
}).strict();
export async function kits(db: Db) {
  const { rows } = await db.query(
    `SELECT k.*, s.name AS especialidade FROM first_visit_kits k LEFT JOIN specialties s ON s.id = k.specialty_id ORDER BY k.specialty_id NULLS FIRST, s.name`);
  return { kits: rows.map((k: any) => ({ id: k.id as string, especialidade: k.specialty_id ? { id: k.specialty_id as string, nome: k.especialidade as string } : null,
    texto: k.body as string, ativo: k.active as boolean, atualizado: { em: k.updated_at as Date, por: k.updated_by as string } })) };
}
export async function gravarKit(db: Db, ctx: Ctx, b: z.infer<typeof kitSchema>) {
  if (b.especialidade_id && !(await db.query(`SELECT 1 FROM specialties WHERE id = $1`, [b.especialidade_id])).rowCount) throw notFound('Especialidade');
  const { rows: [k] } = await db.query(
    `INSERT INTO first_visit_kits (tenant_id, specialty_id, body, active, updated_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (tenant_id, coalesce(specialty_id, '00000000-0000-0000-0000-000000000000'::uuid))
     DO UPDATE SET body = EXCLUDED.body, active = EXCLUDED.active, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING id`,
    [ctx.tenantId, b.especialidade_id, b.texto, b.ativo, ator(ctx)]);
  await audit(db, ctx, { entity: 'first_visit_kit', entityId: k.id, action: 'alteracao', diff: { especialidade: b.especialidade_id, ativo: b.ativo } });
  return (await kits(db)).kits.find((x) => x.id === k.id)!;
}
/** O kit do agendamento: o da especialidade do procedimento, senão o geral; só para a primeira consulta. */
const SQL_KIT = `SELECT a.id, a.start_at, a.subtype::text AS subtipo, a.status::text AS status, p.id AS patient_id, p.name, p.phone_whatsapp AS tel,
    pf.name AS profissional, s.name AS especialidade, r.name AS sala, coalesce(ke.body, kg.body) AS kit
  FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms r ON r.id = a.room_id
  LEFT JOIN professionals pf ON pf.id = a.professional_id LEFT JOIN specialties s ON s.id = pr.specialty_id
  LEFT JOIN first_visit_kits ke ON ke.specialty_id = pr.specialty_id AND ke.active
  LEFT JOIN first_visit_kits kg ON kg.specialty_id IS NULL AND kg.active`;
const textoKit = (r: any, ctx: Ctx) => `Olá, ${primeiro(r.name)}! Sua primeira consulta${r.especialidade ? ` de ${r.especialidade}` : ''} no ${ctx.tenantName} é em `
  + `${new Date(r.start_at).toLocaleDateString('pt-BR', { timeZone: ctx.timezone })} às ${hhmm(r.start_at, ctx.timezone)}${r.profissional ? `, com ${r.profissional}` : ''}.\n\n${r.kit}`;
export async function kitDoAgendamento(db: Db, ctx: Ctx, appointmentId: string) {
  const { rows: [r] } = await db.query(`${SQL_KIT} WHERE a.id = $1`, [appointmentId]);
  if (!r) throw notFound('Agendamento');
  if (r.subtipo !== 'primeira_consulta') throw new AppError(422, 'NAO_E_PRIMEIRA_CONSULTA', 'O kit é da primeira consulta');
  if (!r.kit) throw new AppError(404, 'SEM_KIT', 'Nenhum kit da primeira consulta cadastrado (geral ou da especialidade)');
  const { rows: [m] } = await db.query(`SELECT max(sent_at) AS em FROM patient_messages WHERE patient_id = $1 AND kind = 'kit'`, [r.patient_id]);
  const texto = textoKit(r, ctx);
  return { agendamento_id: r.id as string, paciente_id: r.patient_id as string, especialidade: r.especialidade as string | null, texto,
    whatsapp: wa(r.tel, texto), enviado_em: m.em as Date | null };
}
/** Bloco do kit no comprovante impresso (fora do texto congelado); vazio se não for primeira consulta ou não houver kit. */
export async function kitHtml(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(`${SQL_KIT} WHERE a.id = $1`, [appointmentId]);
  if (!r || r.subtipo !== 'primeira_consulta' || !r.kit) return '';
  return `<div class="doc"><h2>Sua primeira consulta${r.especialidade ? `: ${esc(r.especialidade)}` : ''}</h2><p class="texto">${esc(r.kit).replace(/\n/g, '<br>')}</p></div>`;
}

/** Portal (ADR-564, 565): atraso do médico hoje e o kit da próxima primeira consulta, a partir dos próximos do painel. */
export function portalAvisos(proximos: { inicio: Date; profissional: string | null; especialidade: string | null; kit_primeira_consulta: string | null;
  atraso_medico_min: number | null }[], tz: string) {
  const hoje = diaIso(new Date(), tz);
  return {
    atrasos: proximos.filter((a) => a.atraso_medico_min && diaIso(a.inicio, tz) === hoje)
      .map((a) => ({ profissional: a.profissional ?? 'O médico', minutos: a.atraso_medico_min!, hora: hhmm(a.inicio, tz) })),
    kits: proximos.filter((a) => a.kit_primeira_consulta)
      .map((a) => ({ inicio: a.inicio, dia: dataBR(diaIso(a.inicio, tz)), especialidade: a.especialidade, texto: a.kit_primeira_consulta! })),
  };
}

// ------------------------------------------------------------------ pesquisa na saída pelo totem (ADR-566)
export const pesquisaSchema = z.object({ ativo: z.boolean() }).strict();
export async function alterarPesquisa(db: Db, ctx: Ctx, kioskId: string, b: z.infer<typeof pesquisaSchema>) {
  const { rows: [k] } = await db.query(`UPDATE checkin_kiosks SET survey = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [kioskId, b.ativo]);
  if (!k) throw notFound('Totem ativo');
  await audit(db, ctx, { entity: 'checkin_kiosk', entityId: kioskId, action: b.ativo ? 'pesquisa_ligada' : 'pesquisa_desligada' });
  return { id: kioskId, pesquisa: b.ativo };
}
export const NOTAS = { 1: 'Muito ruim', 2: 'Ruim', 3: 'Regular', 4: 'Bom', 5: 'Muito bom' } as const;
export const avaliacaoSchema = z.object({ nota: z.coerce.number().int().min(1).max(5) });
/** Uma avaliação a cada 3 s por totem (memória do processo): evita toques repetidos. */
const ULTIMA = new Map<string, number>();
export const AVALIACAO_INTERVALO_MS = 3000;
export const zerarAvaliacoes = () => ULTIMA.clear();
export async function avaliar(db: Db, kioskId: string, nota: number) {
  const { rows: [k] } = await db.query(`SELECT tenant_id, survey FROM checkin_kiosks WHERE id = $1 AND revoked_at IS NULL`, [kioskId]);
  if (!k?.survey) return { ok: false as const, motivo: 'DESLIGADA' as const };
  if (Date.now() - (ULTIMA.get(kioskId) ?? 0) < AVALIACAO_INTERVALO_MS) return { ok: false as const, motivo: 'REPETIDA' as const };
  ULTIMA.set(kioskId, Date.now());
  await db.query(`INSERT INTO kiosk_feedback (tenant_id, kiosk_id, score) VALUES ($1,$2,$3)`, [k.tenant_id, kioskId, nota]);
  return { ok: true as const };
}
export const resultadoSchema = periodo(92);
export async function resultadoPesquisa(db: Db, ctx: Ctx, q: z.infer<typeof resultadoSchema>) {
  const filtro = `(f.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date`;
  const { rows: dist } = await db.query(`SELECT f.score, count(*)::int AS n FROM kiosk_feedback f WHERE ${filtro} GROUP BY 1`, [ctx.timezone, q.de, q.ate]);
  const { rows: dias } = await db.query(
    `SELECT (f.created_at AT TIME ZONE $1)::date::text AS dia, count(*)::int AS n, round(avg(f.score), 2)::float AS media FROM kiosk_feedback f
      WHERE ${filtro} GROUP BY 1 ORDER BY 1`, [ctx.timezone, q.de, q.ate]);
  const { rows: tot } = await db.query(
    `SELECT k.name, count(*)::int AS n, round(avg(f.score), 2)::float AS media FROM kiosk_feedback f JOIN checkin_kiosks k ON k.id = f.kiosk_id
      WHERE ${filtro} GROUP BY 1 ORDER BY 2 DESC`, [ctx.timezone, q.de, q.ate]);
  const total = dist.reduce((s: number, r: any) => s + r.n, 0);
  const soma = dist.reduce((s: number, r: any) => s + r.n * r.score, 0);
  const bons = dist.filter((r: any) => r.score >= 4).reduce((s: number, r: any) => s + r.n, 0);
  return { de: q.de, ate: q.ate, total, media: total ? Math.round((soma / total) * 100) / 100 : null,
    satisfeitos_pct: total ? Math.round((bons / total) * 1000) / 10 : null,
    distribuicao: ([1, 2, 3, 4, 5] as const).map((n) => ({ nota: n, nome: NOTAS[n], total: dist.find((r: any) => r.score === n)?.n ?? 0 })),
    por_dia: dias.map((r: any) => ({ dia: r.dia as string, total: r.n as number, media: r.media as number })),
    por_totem: tot.map((r: any) => ({ totem: r.name as string, total: r.n as number, media: r.media as number })) };
}
