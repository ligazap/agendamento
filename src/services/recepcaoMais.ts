/**
 * Recepção, leva ADR-567 a 577 (migration 248). A etapa do guichê na fila fica em chamada.ts.
 *  - Ligações recebidas (ADR-567): registro com motivo e desfecho; relatório por hora, motivo e desfecho.
 *  - Modelos de mensagem (ADR-568): texto com {nome}, {data}, {hora}, {medico}, {servico}, {sala}, {protocolo} e
 *    {hospital}; a recepção escolhe o paciente (e o agendamento) e abre o WhatsApp com o texto pronto.
 *  - Mapa de salas do dia (ADR-569): quem atende em qual sala e em que horário, das grades do dia; HTML para imprimir.
 *  - Pacientes que não chegaram (ADR-570): agendamentos de hoje cujo horário passou sem senha, com mensagem pronta.
 *  - Histórico do cadastro (ADR-571): as alterações do cadastro, campo a campo, a partir da auditoria.
 *  - Documentos do atendimento (ADR-572): o que o paciente traz por procedimento; a recepção marca o entregue.
 *  - Contato conferido (ADR-573) e agendamento restrito à equipe (ADR-574).
 *  - Guichês (ADR-575): cadastro dos guichês e a chave da etapa do guichê na fila.
 *  - Tempo de permanência (ADR-576) e espera por dia da semana e hora (ADR-577).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { maskPhone } from '../lib/format.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';
import {  } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const uuid = z.string().uuid();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const hhmm = (d: Date | string, tz: string) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
const dataBR = (d: string) => d.slice(0, 10).split('-').reverse().join('/');
const wa = (tel: string | null, texto: string) => (tel ? `https://wa.me/${tel.replace(/\D/g, '')}?text=${encodeURIComponent(texto)}` : null);
const primeiro = (nome: string) => String(nome).trim().split(/\s+/)[0];
const periodo = (max: number) => z.object({ de: dia, ate: dia })
  .refine((q) => q.de <= q.ate && Date.parse(q.ate) - Date.parse(q.de) <= max * 864e5, `Período de até ${max} dias`);
const pct = (n: number, t: number) => (t ? Math.round((n / t) * 1000) / 10 : null);
const media = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const mediana = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)]; };

// ------------------------------------------------------------------ ligações recebidas (ADR-567)
export const MOTIVOS_LIGACAO = { agendar: 'Agendar', remarcar: 'Remarcar', cancelar: 'Cancelar', confirmar: 'Confirmar', duvida: 'Dúvida',
  resultado: 'Resultado de exame', financeiro: 'Financeiro', reclamacao: 'Reclamação', outro: 'Outro' } as const;
export const DESFECHOS_LIGACAO = { resolvido: 'Resolvido', agendado: 'Agendou', remarcado: 'Remarcou', cancelado: 'Cancelou', retornar: 'Retornar a ligação',
  transferido: 'Transferido', sem_solucao: 'Sem solução' } as const;
export const ligacaoSchema = z.object({
  paciente_id: uuid.optional(), agendamento_id: uuid.optional(),
  nome: z.string().trim().min(2).max(80).optional(),
  telefone: z.string().trim().max(30).optional(),
  motivo: z.enum(Object.keys(MOTIVOS_LIGACAO) as [keyof typeof MOTIVOS_LIGACAO]),
  desfecho: z.enum(Object.keys(DESFECHOS_LIGACAO) as [keyof typeof DESFECHOS_LIGACAO]),
  observacao: z.string().trim().min(2).max(300).optional(),
  duracao_s: z.number().int().min(1).max(7200).optional(),
}).strict();
const ligView = (r: any) => ({ id: r.id as string, em: r.created_at as Date, por: r.created_by as string,
  paciente: r.patient_id ? { id: r.patient_id as string, nome: r.paciente as string, prontuario: r.prontuario as string } : null,
  agendamento: r.appointment_id ? { id: r.appointment_id as string, protocolo: r.protocolo as string } : null,
  nome: r.caller_name as string | null, telefone: r.phone_last4 ? `***${r.phone_last4}` : null,
  motivo: r.reason as string, motivo_nome: MOTIVOS_LIGACAO[r.reason as keyof typeof MOTIVOS_LIGACAO], desfecho: r.outcome as string,
  desfecho_nome: DESFECHOS_LIGACAO[r.outcome as keyof typeof DESFECHOS_LIGACAO], observacao: r.note as string | null, duracao_s: r.duration_s as number | null });
const SQL_LIG = `SELECT c.*, p.name AS paciente, p.medical_record AS prontuario, a.protocol AS protocolo FROM reception_calls c
  LEFT JOIN patients p ON p.id = c.patient_id LEFT JOIN appointments a ON a.id = c.appointment_id`;
export async function registrarLigacao(db: Db, ctx: Ctx, b: z.infer<typeof ligacaoSchema>) {
  if (b.paciente_id && !(await db.query(`SELECT 1 FROM patients_data WHERE id = $1`, [b.paciente_id])).rowCount) throw notFound('Paciente');
  if (b.agendamento_id) {
    const { rows: [a] } = await db.query(`SELECT patient_id FROM appointments WHERE id = $1`, [b.agendamento_id]);
    if (!a) throw notFound('Agendamento');
    if (b.paciente_id && a.patient_id !== b.paciente_id) throw new AppError(422, 'AGENDAMENTO_DE_OUTRO_PACIENTE', 'O agendamento é de outro paciente');
  }
  const dig = (b.telefone ?? '').replace(/\D/g, '');
  const { rows: [c] } = await db.query(
    `INSERT INTO reception_calls (tenant_id, patient_id, appointment_id, caller_name, phone_last4, reason, outcome, note, duration_s, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, b.paciente_id ?? null, b.agendamento_id ?? null, b.nome ?? null, dig.length >= 4 ? dig.slice(-4) : null, b.motivo, b.desfecho,
     b.observacao ?? null, b.duracao_s ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'reception_call', entityId: c.id, action: 'inclusao', diff: { motivo: b.motivo, desfecho: b.desfecho } });
  const { rows: [r] } = await db.query(`${SQL_LIG} WHERE c.id = $1`, [c.id]);
  return ligView(r);
}
export const ligacoesSchema = z.object({ dia: dia.optional(), retornar: z.enum(['sim']).optional() });
export async function ligacoes(db: Db, ctx: Ctx, q: z.infer<typeof ligacoesSchema>) {
  const d = q.dia ?? diaIso(new Date(), ctx.timezone);
  const { rows } = q.retornar
    ? await db.query(`${SQL_LIG} WHERE c.outcome = 'retornar' AND c.created_at > now() - interval '7 days' ORDER BY c.created_at LIMIT 200`)
    : await db.query(`${SQL_LIG} WHERE (c.created_at AT TIME ZONE $1)::date = $2::date ORDER BY c.created_at DESC LIMIT 500`, [ctx.timezone, d]);
  return { dia: d, ligacoes: rows.map(ligView) };
}
export const relLigacoesSchema = periodo(92);
export async function relatorioLigacoes(db: Db, ctx: Ctx, q: z.infer<typeof relLigacoesSchema>) {
  const filtro = `(c.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date`;
  const p = [ctx.timezone, q.de, q.ate];
  const { rows: hrs } = await db.query(`SELECT extract(hour FROM c.created_at AT TIME ZONE $1)::int AS hora, count(*)::int AS n FROM reception_calls c WHERE ${filtro} GROUP BY 1 ORDER BY 1`, p);
  const { rows: mot } = await db.query(`SELECT c.reason, count(*)::int AS n FROM reception_calls c WHERE ${filtro} GROUP BY 1 ORDER BY 2 DESC`, p);
  const { rows: des } = await db.query(`SELECT c.outcome, count(*)::int AS n FROM reception_calls c WHERE ${filtro} GROUP BY 1 ORDER BY 2 DESC`, p);
  const { rows: [t] } = await db.query(`SELECT count(*)::int AS n, round(avg(c.duration_s))::int AS dur FROM reception_calls c WHERE ${filtro}`, p);
  return { de: q.de, ate: q.ate, total: t.n as number, duracao_media_s: t.dur as number | null,
    resolvidas_pct: pct(des.filter((d: any) => !['retornar', 'sem_solucao', 'transferido'].includes(d.outcome)).reduce((s: number, d: any) => s + d.n, 0), t.n),
    por_hora: hrs.map((h: any) => ({ hora: h.hora as number, total: h.n as number })),
    por_motivo: mot.map((m: any) => ({ motivo: m.reason as string, nome: MOTIVOS_LIGACAO[m.reason as keyof typeof MOTIVOS_LIGACAO], total: m.n as number })),
    por_desfecho: des.map((d: any) => ({ desfecho: d.outcome as string, nome: DESFECHOS_LIGACAO[d.outcome as keyof typeof DESFECHOS_LIGACAO], total: d.n as number })) };
}

// ------------------------------------------------------------------ modelos de mensagem (ADR-568)
export const VARIAVEIS = ['nome', 'data', 'hora', 'medico', 'servico', 'sala', 'protocolo', 'hospital'] as const;
export const CATEGORIAS_MODELO = { agendamento: 'Agendamento', confirmacao: 'Confirmação', preparo: 'Preparo', documentos: 'Documentos', financeiro: 'Financeiro', geral: 'Geral' } as const;
export const modeloSchema = z.object({
  id: uuid.optional(),
  nome: z.string().trim().min(3).max(60),
  categoria: z.enum(Object.keys(CATEGORIAS_MODELO) as [keyof typeof CATEGORIAS_MODELO]).default('geral'),
  texto: z.string().trim().min(10).max(1000)
    .refine((t) => [...t.matchAll(/\{(\w+)\}/g)].every((m) => (VARIAVEIS as readonly string[]).includes(m[1])), `Variáveis aceitas: ${VARIAVEIS.map((v) => `{${v}}`).join(', ')}`),
  ativo: z.boolean().default(true),
}).strict();
const modView = (m: any) => ({ id: m.id as string, nome: m.name as string, categoria: m.category as string,
  categoria_nome: CATEGORIAS_MODELO[m.category as keyof typeof CATEGORIAS_MODELO], texto: m.body as string, ativo: m.active as boolean,
  usa_agendamento: /\{(data|hora|medico|servico|sala|protocolo)\}/.test(m.body), atualizado: { em: m.updated_at as Date, por: m.updated_by as string } });
export async function modelos(db: Db) {
  const { rows } = await db.query(`SELECT * FROM message_templates ORDER BY active DESC, category, name`);
  return { modelos: rows.map(modView), variaveis: VARIAVEIS };
}
export async function gravarModelo(db: Db, ctx: Ctx, b: z.infer<typeof modeloSchema>) {
  await db.query('SAVEPOINT modelo');
  let id: string;
  try {
    if (b.id) {
      const { rows: [m] } = await db.query(`UPDATE message_templates SET name = $2, category = $3, body = $4, active = $5, updated_by = $6, updated_at = now()
                                             WHERE id = $1 RETURNING id`, [b.id, b.nome, b.categoria, b.texto, b.ativo, ator(ctx)]);
      if (!m) throw notFound('Modelo');
      id = m.id;
    } else {
      ({ rows: [{ id }] } = await db.query(`INSERT INTO message_templates (tenant_id, name, category, body, active, updated_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [ctx.tenantId, b.nome, b.categoria, b.texto, b.ativo, ator(ctx)]));
    }
    await db.query('RELEASE SAVEPOINT modelo');
  } catch (e: any) {
    await db.query('ROLLBACK TO SAVEPOINT modelo');
    if (e?.code === '23505') throw new AppError(409, 'MODELO_JA_EXISTE', 'Já existe um modelo com esse nome');
    throw e;
  }
  await audit(db, ctx, { entity: 'message_template', entityId: id, action: b.id ? 'alteracao' : 'inclusao', diff: { nome: b.nome, ativo: b.ativo } });
  const { rows: [m] } = await db.query(`SELECT * FROM message_templates WHERE id = $1`, [id]);
  return modView(m);
}
export const usoModeloSchema = z.object({ paciente_id: uuid, agendamento_id: uuid.optional() }).strict();
/** Texto pronto para o paciente; sem agendamento, as variáveis do agendamento não podem aparecer no modelo. */
export async function usarModelo(db: Db, ctx: Ctx, id: string, b: z.infer<typeof usoModeloSchema>) {
  const { rows: [m] } = await db.query(`SELECT * FROM message_templates WHERE id = $1 AND active`, [id]);
  if (!m) throw notFound('Modelo ativo');
  const { rows: [p] } = await db.query(`SELECT id, name, phone_whatsapp AS tel FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  let a: any = null;
  if (b.agendamento_id) {
    ({ rows: [a] } = await db.query(
      `SELECT a.patient_id, a.protocol, a.start_at, pr.name AS servico, pf.name AS medico, r.name AS sala FROM appointments a
         JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id LEFT JOIN rooms r ON r.id = a.room_id
        WHERE a.id = $1`, [b.agendamento_id]));
    if (!a) throw notFound('Agendamento');
    if (a.patient_id !== p.id) throw new AppError(422, 'AGENDAMENTO_DE_OUTRO_PACIENTE', 'O agendamento é de outro paciente');
  } else if (modView(m).usa_agendamento) throw new AppError(422, 'MODELO_PEDE_AGENDAMENTO', 'Este modelo usa dados do agendamento: escolha o agendamento');
  const vals: Record<string, string> = { nome: primeiro(p.name), hospital: ctx.tenantName,
    ...(a ? { data: new Date(a.start_at).toLocaleDateString('pt-BR', { timeZone: ctx.timezone }), hora: hhmm(a.start_at, ctx.timezone),
      medico: a.medico ?? 'a equipe', servico: a.servico, sala: a.sala ?? '', protocolo: a.protocol } : {}) };
  const texto = String(m.body).replace(/\{(\w+)\}/g, (_x, k) => vals[k] ?? '');
  return { modelo: { id: m.id as string, nome: m.name as string }, paciente_id: p.id as string, texto, whatsapp: wa(p.tel, texto) };
}

// ------------------------------------------------------------------ mapa de salas do dia (ADR-569)
export const mapaSchema = z.object({ dia: dia.optional() });
const TIPOS: Record<string, string> = { consulta: 'Consulta', exame: 'Exame', cirurgia: 'Cirurgia', medicacao: 'Infusão' };
export async function mapaSalas(db: Db, ctx: Ctx, q: z.infer<typeof mapaSchema>) {
  const d = q.dia ?? diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(
    `SELECT r.id AS sala_id, r.name AS sala, r.floor AS andar, t.appointment_type::text AS tipo, t.start_time::text AS inicio, t.end_time::text AS fim,
            pf.id AS prof_id, pf.name AS profissional, coalesce(sp.name, sp2.name) AS especialidade, e.name AS equipamento,
            (SELECT count(*)::int FROM appointments a WHERE a.room_id = r.id AND a.status::text NOT IN ('cancelado','reagendado')
                AND (a.start_at AT TIME ZONE $2)::date = $1::date AND (a.professional_id IS NOT DISTINCT FROM t.professional_id)
                AND (a.start_at AT TIME ZONE $2)::time >= t.start_time AND (a.start_at AT TIME ZONE $2)::time < t.end_time) AS agendados,
            EXISTS (SELECT 1 FROM schedule_blocks b WHERE (b.room_id = r.id OR b.professional_id = t.professional_id)
                AND b.period && tstzrange(($1::date + t.start_time) AT TIME ZONE $2, ($1::date + t.end_time) AT TIME ZONE $2)) AS bloqueio
       FROM schedule_templates t JOIN rooms r ON r.id = t.room_id LEFT JOIN professionals pf ON pf.id = t.professional_id
       LEFT JOIN specialties sp ON sp.id = t.specialty_id LEFT JOIN specialties sp2 ON sp2.id = pf.specialty_id
       LEFT JOIN equipments e ON e.id = t.equipment_id
      WHERE t.active AND t.weekday = extract(isodow FROM $1::date) AND $1::date >= t.valid_from AND (t.valid_until IS NULL OR $1::date <= t.valid_until)
        AND grade_semana_ok(t.valid_from, t.week_interval, $1::date)
      ORDER BY r.floor NULLS LAST, r.name, t.start_time`, [d, ctx.timezone]);
  const agora = d === diaIso(new Date(), ctx.timezone) ? hhmm(new Date(), ctx.timezone) : null;
  const salas = new Map<string, any>();
  for (const x of rows as any[]) {
    if (!salas.has(x.sala_id)) salas.set(x.sala_id, { id: x.sala_id, nome: x.sala, andar: x.andar, turnos: [] as any[] });
    const ini = x.inicio.slice(0, 5), fim = x.fim.slice(0, 5);
    salas.get(x.sala_id).turnos.push({ inicio: ini, fim, tipo: x.tipo, tipo_nome: TIPOS[x.tipo] ?? x.tipo, profissional: x.profissional, especialidade: x.especialidade,
      equipamento: x.equipamento, agendados: x.agendados, bloqueio: x.bloqueio, agora: !!agora && ini <= agora && agora < fim });
  }
  return { dia: d, agora, salas: [...salas.values()] };
}
export async function mapaSalasHtml(db: Db, ctx: Ctx, q: z.infer<typeof mapaSchema>) {
  const m = await mapaSalas(db, ctx, q);
  const linhas = m.salas.map((s) => s.turnos.map((t: any, i: number) => `<tr>${i ? '' : `<td rowspan="${s.turnos.length}"><b>${esc(s.nome)}</b>${s.andar ? `<br><small>${esc(s.andar)}</small>` : ''}</td>`}
<td>${esc(t.inicio)}–${esc(t.fim)}</td><td>${esc(t.profissional ?? t.equipamento ?? '—')}${t.especialidade ? `<br><small>${esc(t.especialidade)}</small>` : ''}</td><td>${esc(t.tipo_nome)}</td>
<td>${t.bloqueio ? 'bloqueio no período' : ''}</td></tr>`).join('')).join('');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Mapa de salas ${esc(dataBR(m.dia))}</title><meta name="robots" content="noindex">
<style>body{font-family:Arial,Helvetica,sans-serif;color:#000;margin:16px}table{border-collapse:collapse;width:100%;font-size:14px}td,th{border:1px solid #444;padding:6px;text-align:left;vertical-align:top}
th{background:#eee}h1{font-size:20px;margin:0 0 4px}.dica{font-size:12px;color:#444}@media print{.dica{display:none}}</style></head><body>
<p class="dica">Imprima pelo navegador (Ctrl+P).</p><h1>${esc(ctx.tenantName)} · Mapa de salas</h1><p>${esc(dataBR(m.dia))}</p>
${m.salas.length ? `<table><thead><tr><th>Sala</th><th>Horário</th><th>Profissional</th><th>Atendimento</th><th>Observação</th></tr></thead><tbody>${linhas}</tbody></table>` : '<p>Nenhuma agenda no dia.</p>'}
</body></html>`;
}

// ------------------------------------------------------------------ pacientes que não chegaram (ADR-570)
export const naoChegaramSchema = z.object({ minutos: z.coerce.number().int().min(5).max(180).default(15) });
export async function naoChegaram(db: Db, ctx: Ctx, q: z.infer<typeof naoChegaramSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.id AS patient_id, p.name, p.medical_record, p.phone_whatsapp AS tel, pr.name AS servico,
            pf.name AS medico, extract(epoch FROM now() - a.start_at)::int / 60 AS atraso_min,
            (SELECT max(m.sent_at) FROM patient_messages m WHERE m.patient_id = p.id AND m.kind = 'nao_chegou' AND (m.sent_at AT TIME ZONE $1)::date >= $2::date - 1) AS avisado_em,
            EXISTS (SELECT 1 FROM telehealth_sessions t WHERE t.appointment_id = a.id) AS tele
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id
      WHERE (a.start_at AT TIME ZONE $1)::date = $2::date AND a.status::text IN ('agendado','confirmado')
        AND a.start_at < now() - make_interval(mins => $3)
        AND NOT EXISTS (SELECT 1 FROM queue_tickets q WHERE q.appointment_id = a.id AND q.status <> 'cancelado')
      ORDER BY a.start_at LIMIT 200`, [ctx.timezone, hoje, q.minutos]);
  return { dia: hoje, minutos: q.minutos, pacientes: rows.filter((r: any) => !r.tele).map((r: any) => {
    const texto = `Olá, ${primeiro(r.name)}! Aqui é do ${ctx.tenantName}. Seu atendimento (${r.servico}) estava marcado hoje às ${hhmm(r.start_at, ctx.timezone)} `
      + `e ainda não registramos a sua chegada. Você está a caminho? Se não puder vir, responda para remarcarmos.`;
    return { agendamento: { id: r.id as string, protocolo: r.protocol as string, inicio: r.start_at as Date, servico: r.servico as string, medico: r.medico as string | null,
      situacao: r.status as string }, paciente: { id: r.patient_id as string, nome: r.name as string, prontuario: r.medical_record as string, telefone: maskPhone(r.tel) },
      atraso_min: r.atraso_min as number, avisado_em: r.avisado_em as Date | null, mensagem: texto, whatsapp: wa(r.tel, texto) };
  }) };
}

// ------------------------------------------------------------------ histórico do cadastro (ADR-571)
const CAMPOS: Record<string, string> = { nome: 'Nome', nome_social: 'Nome social', cpf: 'CPF', data_nascimento: 'Nascimento', telefone: 'WhatsApp', telefone2: 'Outro telefone',
  email: 'E-mail', sexo: 'Sexo', raca_cor: 'Raça/cor', nome_mae: 'Nome da mãe', cns: 'CNS', convenio: 'Convênio', convenio_id: 'Convênio', plano: 'Plano', plano_id: 'Plano',
  carteirinha: 'Carteirinha', carteirinha_validade: 'Validade da carteirinha', carteirinha_desde: 'Adesão ao plano', cep: 'CEP', logradouro: 'Logradouro', numero: 'Número',
  complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', uf: 'UF', contato_emergencia: 'Contato de emergência', parentesco_emergencia: 'Parentesco',
  telefone_emergencia: 'Telefone de emergência', documento_tipo: 'Documento', documento_numero: 'Número do documento', nacionalidade: 'Nacionalidade',
  origem: 'Origem', origem_detalhe: 'Quem indicou', prontuario: 'Prontuário' };
const ACOES: Record<string, string> = { cadastro: 'Cadastro', atualizacao_cadastro: 'Alteração do cadastro', contato_conferido: 'Contato conferido',
  restricao_agendamento: 'Agendamento restrito', restricao_removida: 'Restrição removida', unificacao: 'Unificação', foto: 'Foto' };
export async function historicoCadastro(db: Db, patientId: string) {
  if (!(await db.query(`SELECT 1 FROM patients_data WHERE id = $1`, [patientId])).rowCount) throw notFound('Paciente');
  const { rows } = await db.query(
    `SELECT created_at, actor_name, action, diff, reason FROM audit_logs
      WHERE entity = 'patient' AND entity_id = $1 AND action = ANY($2::text[]) ORDER BY created_at DESC LIMIT 200`, [patientId, Object.keys(ACOES)]);
  const txt = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return { historico: rows.map((r: any) => ({ em: r.created_at as Date, por: r.actor_name as string, acao: r.action as string,
    acao_nome: ACOES[r.action] ?? r.action, motivo: r.reason as string | null,
    campos: r.action === 'atualizacao_cadastro' && r.diff ? Object.entries(r.diff as Record<string, any>).map(([k, v]) => ({ campo: k, nome: CAMPOS[k] ?? k,
      de: txt(v?.de), para: txt(v?.para) })) : [] })) };
}

// ------------------------------------------------------------------ documentos do atendimento (ADR-572)
export const docSchema = z.object({ procedimento_id: uuid, nome: z.string().trim().min(3).max(80), obrigatorio: z.boolean().default(true), ativo: z.boolean().default(true) }).strict();
export async function docsConfig(db: Db, procId?: string) {
  const { rows } = await db.query(
    `SELECT d.*, pr.name AS procedimento FROM procedure_required_docs d JOIN procedures pr ON pr.id = d.procedure_id
      WHERE ($1::uuid IS NULL OR d.procedure_id = $1) ORDER BY pr.name, d.active DESC, d.name LIMIT 1000`, [procId ?? null]);
  return { documentos: rows.map((d: any) => ({ id: d.id as string, procedimento: { id: d.procedure_id as string, nome: d.procedimento as string }, nome: d.name as string,
    obrigatorio: d.mandatory as boolean, ativo: d.active as boolean })) };
}
export async function gravarDoc(db: Db, ctx: Ctx, b: z.infer<typeof docSchema>) {
  if (!(await db.query(`SELECT 1 FROM procedures WHERE id = $1`, [b.procedimento_id])).rowCount) throw notFound('Procedimento');
  const { rows: [d] } = await db.query(
    `INSERT INTO procedure_required_docs (tenant_id, procedure_id, name, mandatory, active, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (tenant_id, procedure_id, lower(name)) DO UPDATE SET mandatory = EXCLUDED.mandatory, active = EXCLUDED.active, updated_by = EXCLUDED.updated_by, updated_at = now()
     RETURNING id`, [ctx.tenantId, b.procedimento_id, b.nome, b.obrigatorio, b.ativo, ator(ctx)]);
  await audit(db, ctx, { entity: 'procedure_required_doc', entityId: d.id, action: 'alteracao', diff: { nome: b.nome, obrigatorio: b.obrigatorio, ativo: b.ativo } });
  return (await docsConfig(db, b.procedimento_id)).documentos.find((x) => x.id === d.id)!;
}
export async function docsDoAgendamento(db: Db, appointmentId: string) {
  const { rows: [a] } = await db.query(`SELECT id, procedure_id, protocol FROM appointments WHERE id = $1`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  const { rows } = await db.query(
    `SELECT d.id, d.name, d.mandatory, c.delivered, c.checked_by, c.checked_at FROM procedure_required_docs d
       LEFT JOIN appointment_doc_checks c ON c.doc_id = d.id AND c.appointment_id = $2
      WHERE d.procedure_id = $1 AND d.active ORDER BY d.mandatory DESC, d.name`, [a.procedure_id, a.id]);
  const docs = rows.map((d: any) => ({ id: d.id as string, nome: d.name as string, obrigatorio: d.mandatory as boolean, entregue: d.delivered ?? null,
    conferido: d.checked_at ? { em: d.checked_at as Date, por: d.checked_by as string } : null }));
  const faltam = docs.filter((d) => d.obrigatorio && d.entregue !== true).length;
  return { agendamento_id: a.id as string, protocolo: a.protocol as string, documentos: docs, faltam_obrigatorios: faltam, completo: faltam === 0 };
}
export const conferirDocsSchema = z.object({ itens: z.array(z.object({ documento_id: uuid, entregue: z.boolean() }).strict()).min(1).max(50) }).strict();
export async function conferirDocs(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof conferirDocsSchema>) {
  const atual = await docsDoAgendamento(db, appointmentId);
  const validos = new Set(atual.documentos.map((d) => d.id));
  if (b.itens.some((i) => !validos.has(i.documento_id))) throw new AppError(422, 'DOCUMENTO_INVALIDO', 'Documento não pertence ao procedimento do agendamento');
  for (const i of b.itens)
    await db.query(`INSERT INTO appointment_doc_checks (tenant_id, appointment_id, doc_id, delivered, checked_by) VALUES ($1,$2,$3,$4,$5)
                    ON CONFLICT (tenant_id, appointment_id, doc_id) DO UPDATE SET delivered = EXCLUDED.delivered, checked_by = EXCLUDED.checked_by, checked_at = now()`,
      [ctx.tenantId, appointmentId, i.documento_id, i.entregue, ator(ctx)]);
  const r = await docsDoAgendamento(db, appointmentId);
  await audit(db, ctx, { entity: 'appointment', entityId: appointmentId, action: 'documentos_conferidos', diff: { itens: b.itens.length, faltam: r.faltam_obrigatorios } });
  return r;
}

// ------------------------------------------------------------------ contato conferido (ADR-573) e agendamento restrito (ADR-574)
export const CONTATO_VALIDADE_MESES = 12;
export async function conferirContato(db: Db, ctx: Ctx, patientId: string) {
  const { rows: [p] } = await db.query(`UPDATE patients_data SET contact_checked_at = now(), contact_checked_by = $2 WHERE id = $1 AND merged_into IS NULL RETURNING contact_checked_at`,
    [patientId, ator(ctx)]);
  if (!p) throw notFound('Paciente');
  await audit(db, ctx, { entity: 'patient', entityId: patientId, action: 'contato_conferido' });
  return { conferido_em: p.contact_checked_at as Date, por: ator(ctx), vence_em_meses: CONTATO_VALIDADE_MESES };
}
export const restricaoSchema = z.object({ ativo: z.boolean(), motivo: z.string().trim().min(5).max(300).optional() }).strict()
  .refine((b) => !b.ativo || !!b.motivo, { message: 'Informe o motivo da restrição', path: ['motivo'] });
export async function restringir(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof restricaoSchema>) {
  const { rows: [p] } = await db.query(
    `UPDATE patients_data SET booking_restricted = $2, booking_restricted_reason = $3, booking_restricted_by = $4, booking_restricted_at = now()
      WHERE id = $1 AND merged_into IS NULL RETURNING id`, [patientId, b.ativo, b.ativo ? b.motivo : null, ator(ctx)]);
  if (!p) throw notFound('Paciente');
  await audit(db, ctx, { entity: 'patient', entityId: patientId, action: b.ativo ? 'restricao_agendamento' : 'restricao_removida', reason: b.ativo ? b.motivo : undefined });
  return { ativo: b.ativo, motivo: b.ativo ? b.motivo! : null, por: ator(ctx) };
}
// ------------------------------------------------------------------ guichês (ADR-575)
export const guicheNovoSchema = z.object({ nome: z.string().trim().min(2).max(30) }).strict();
export const etapaGuicheSchema = z.object({ ativo: z.boolean() }).strict();
export async function guiches(db: Db) {
  const { rows } = await db.query(`SELECT * FROM reception_desks ORDER BY active DESC, name`);
  const { rows: [c] } = await db.query(`SELECT enabled, updated_by, updated_at FROM reception_desk_settings`);
  return { etapa_ligada: !!c?.enabled, alterado: c ? { em: c.updated_at as Date, por: c.updated_by as string } : null,
    guiches: rows.map((g: any) => ({ id: g.id as string, nome: g.name as string, ativo: g.active as boolean })) };
}
export async function criarGuiche(db: Db, ctx: Ctx, b: z.infer<typeof guicheNovoSchema>) {
  await db.query('SAVEPOINT guiche');
  try {
    const { rows: [g] } = await db.query(`INSERT INTO reception_desks (tenant_id, name, created_by) VALUES ($1,$2,$3) RETURNING id`, [ctx.tenantId, b.nome, ator(ctx)]);
    await db.query('RELEASE SAVEPOINT guiche');
    await audit(db, ctx, { entity: 'reception_desk', entityId: g.id, action: 'inclusao', diff: { nome: b.nome } });
    return { id: g.id as string, nome: b.nome, ativo: true };
  } catch (e: any) {
    await db.query('ROLLBACK TO SAVEPOINT guiche');
    if (e?.code === '23505') throw new AppError(409, 'GUICHE_JA_EXISTE', 'Já existe um guichê ativo com esse nome');
    throw e;
  }
}
export async function desativarGuiche(db: Db, ctx: Ctx, id: string) {
  const { rows: [g] } = await db.query(`UPDATE reception_desks SET active = false WHERE id = $1 AND active RETURNING id`, [id]);
  if (!g) throw notFound('Guichê ativo');
  await audit(db, ctx, { entity: 'reception_desk', entityId: id, action: 'desativacao' });
  return guiches(db);
}
export async function etapaGuiche(db: Db, ctx: Ctx, b: z.infer<typeof etapaGuicheSchema>) {
  if (b.ativo && !(await db.query(`SELECT 1 FROM reception_desks WHERE active`)).rowCount)
    throw new AppError(422, 'SEM_GUICHE', 'Cadastre ao menos um guichê antes de ligar a etapa');
  await db.query(`INSERT INTO reception_desk_settings (tenant_id, enabled, updated_by) VALUES ($1,$2,$3)
                  ON CONFLICT (tenant_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`, [ctx.tenantId, b.ativo, ator(ctx)]);
  await audit(db, ctx, { entity: 'reception_desk_settings', entityId: ctx.tenantId, action: b.ativo ? 'guiche_ligado' : 'guiche_desligado' });
  return guiches(db);
}

// ------------------------------------------------------------------ tempo de permanência (ADR-576)
export const permanenciaSchema = periodo(92);
export async function permanencia(db: Db, ctx: Ctx, q: z.infer<typeof permanenciaSchema>) {
  const { rows } = await db.query(
    `SELECT q.day::text AS dia, pf.name AS medico,
            extract(epoch FROM q.first_called_at - q.arrived_at) / 60 AS espera,
            extract(epoch FROM coalesce(k.done_at, au.fim) - q.served_at) / 60 AS atendimento,
            extract(epoch FROM coalesce(k.done_at, au.fim) - q.arrived_at) / 60 AS total
       FROM queue_tickets q JOIN appointments a ON a.id = q.appointment_id LEFT JOIN professionals pf ON pf.id = a.professional_id
       LEFT JOIN appointment_checkouts k ON k.appointment_id = a.id
       LEFT JOIN LATERAL (SELECT max(l.created_at) AS fim FROM audit_logs l WHERE l.entity = 'appointment' AND l.entity_id = a.id::text AND l.new_status = 'realizado') au ON true
      WHERE q.day BETWEEN $1::date AND $2::date AND q.status <> 'cancelado' AND q.arrived_at IS NOT NULL`, [q.de, q.ate]);
  const ok = (v: any) => v !== null && v !== undefined && Number(v) >= 0 && Number(v) < 24 * 60;
  const resumo = (xs: any[]) => {
    const esp = xs.filter((r) => ok(r.espera)).map((r) => Math.round(Number(r.espera)));
    const atd = xs.filter((r) => ok(r.atendimento)).map((r) => Math.round(Number(r.atendimento)));
    const tot = xs.filter((r) => ok(r.total)).map((r) => Math.round(Number(r.total)));
    return { pacientes: xs.length, espera_media_min: media(esp), espera_mediana_min: mediana(esp), atendimento_medio_min: media(atd),
      permanencia_media_min: media(tot), permanencia_mediana_min: mediana(tot), concluidos: tot.length };
  };
  const agrupa = (k: (r: any) => string) => { const m = new Map<string, any[]>(); for (const r of rows as any[]) { const c = k(r); m.set(c, [...(m.get(c) ?? []), r]); } return m; };
  return { de: q.de, ate: q.ate, geral: resumo(rows),
    por_dia: [...agrupa((r) => r.dia).entries()].sort().map(([d, xs]) => ({ dia: d, ...resumo(xs) })),
    por_medico: [...agrupa((r) => r.medico ?? '—').entries()].map(([m, xs]) => ({ medico: m, ...resumo(xs) })).sort((a, b) => b.pacientes - a.pacientes) };
}

// ------------------------------------------------------------------ espera por dia da semana e hora (ADR-577)
export const esperaHoraSchema = periodo(184);
const SEMANA = ['', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
export async function esperaPorHora(db: Db, ctx: Ctx, q: z.infer<typeof esperaHoraSchema>) {
  const { rows } = await db.query(
    `SELECT extract(isodow FROM q.arrived_at AT TIME ZONE $1)::int AS dow, extract(hour FROM q.arrived_at AT TIME ZONE $1)::int AS hora,
            count(*)::int AS chegadas, round(avg(extract(epoch FROM q.first_called_at - q.arrived_at) / 60) FILTER (WHERE q.first_called_at >= q.arrived_at))::int AS espera
       FROM queue_tickets q WHERE q.day BETWEEN $2::date AND $3::date AND q.status <> 'cancelado'
      GROUP BY 1, 2 ORDER BY 1, 2`, [ctx.timezone, q.de, q.ate]);
  const horas = [...new Set(rows.map((r: any) => r.hora as number))].sort((a, b) => a - b);
  const pior = [...rows].filter((r: any) => r.espera !== null).sort((a: any, b: any) => b.espera - a.espera)[0];
  return { de: q.de, ate: q.ate, horas,
    dias: [1, 2, 3, 4, 5, 6, 7].filter((d) => rows.some((r: any) => r.dow === d)).map((d) => ({ dia_semana: d, nome: SEMANA[d],
      celulas: horas.map((h) => { const r: any = rows.find((x: any) => x.dow === d && x.hora === h); return { hora: h, chegadas: r?.chegadas ?? 0, espera_media_min: r?.espera ?? null }; }) })),
    pior: pior ? { dia_semana: SEMANA[pior.dow], hora: pior.hora, espera_media_min: pior.espera, chegadas: pior.chegadas } : null };
}
