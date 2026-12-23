/**
 * Voluntariado, refeitório da equipe e empréstimo de itens (ADR-470 a ADR-479).
 *  - Voluntários: termo de adesão (Lei 9.608/98) válido por até 1 ano e áreas habilitadas; turnos com vagas; inscrição
 *    exige termo válido na data, área habilitada, vaga e nenhum choque de horário; presença com entrada e saída; horas.
 *  - Refeitório: refeição pelo crachá (válido e ativo), uma por refeição por dia, conforme o horário; lançamento fora do
 *    horário ou de terceiro (sem crachá) só pela recepção ou administração, com motivo; painel do dia com previsão.
 *  - Empréstimos a pacientes e acompanhantes: catálogo (admin), um empréstimo aberto por item, prazo; devolução com o
 *    estado (danificado vai para manutenção; não devolvido sai de uso).
 *  - Resumo e contador.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const nome = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'hora no formato HH:MM');
const operador = (ctx: Ctx) => ['admin', 'recepcao'].includes(ctx.role);
async function agora(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje, to_char(now() AT TIME ZONE $1, 'HH24:MI') AS hora`, [ctx.timezone]);
  return r as { hoje: string; hora: string };
}
const somaDias = (d: string, n: number) => new Date(Date.parse(d) + n * 86400_000).toISOString().slice(0, 10);
export const AREAS = ['acolhimento', 'recreacao', 'leitura', 'capelania', 'beleza_autoestima', 'artesanato', 'apoio_familia'] as const;

// ------------------------------------------------------------------ voluntários (ADR-470 a ADR-473)
export const voluntarioSchema = z.object({ nome: texto(3, 120), areas: z.array(z.enum(AREAS)).min(1).max(7), termo_assinado_em: data, termo_valido_ate: data }).strict();
function validarTermo(h: string, b: { termo_assinado_em: string; termo_valido_ate: string }) {
  if (b.termo_assinado_em > h) throw new AppError(400, 'TERMO_FUTURO', 'A assinatura do termo não pode ser futura');
  if (b.termo_valido_ate <= h) throw new AppError(400, 'TERMO_VENCIDO', 'O termo já está vencido');
  if (b.termo_valido_ate > somaDias(b.termo_assinado_em, 366)) throw new AppError(400, 'TERMO_LONGO', 'O termo de adesão vale por até 1 ano');
}
export async function cadastrarVoluntario(db: Db, ctx: Ctx, b: z.infer<typeof voluntarioSchema>) {
  const { hoje } = await agora(db, ctx); validarTermo(hoje, b);
  const { rows: [ja] } = await db.query(`SELECT 1 FROM volunteers WHERE lower(name) = lower($1) AND active`, [b.nome]);
  if (ja) throw new AppError(409, 'VOLUNTARIO_EXISTENTE', `${b.nome} já está cadastrado(a)`);
  const { rows: [r] } = await db.query(
    `INSERT INTO volunteers (tenant_id, name, areas, term_signed_on, term_valid_until, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.nome, [...new Set(b.areas)], b.termo_assinado_em, b.termo_valido_ate, nome(ctx)]);
  await audit(db, ctx, { entity: 'volunteer', entityId: r.id, action: 'cadastrar_voluntario', diff: { areas: b.areas, termo_valido_ate: b.termo_valido_ate } });
  return { id: r.id as string };
}
export const termoSchema = voluntarioSchema.pick({ termo_assinado_em: true, termo_valido_ate: true }).strict();
export async function renovarTermo(db: Db, ctx: Ctx, id: string, b: z.infer<typeof termoSchema>) {
  const { hoje } = await agora(db, ctx); validarTermo(hoje, b);
  const { rows: [r] } = await db.query(`UPDATE volunteers SET term_signed_on = $2, term_valid_until = $3 WHERE id = $1 AND active RETURNING id`, [id, b.termo_assinado_em, b.termo_valido_ate]);
  if (!r) throw new AppError(404, 'VOLUNTARIO_NAO_ENCONTRADO', 'Voluntário ativo não encontrado');
  await audit(db, ctx, { entity: 'volunteer', entityId: id, action: 'renovar_termo', diff: b });
  return { ok: true };
}
export const inativarSchema = z.object({ motivo: texto(3, 200) }).strict();
export async function inativarVoluntario(db: Db, ctx: Ctx, id: string, b: z.infer<typeof inativarSchema>) {
  const { rows: [r] } = await db.query(`UPDATE volunteers SET active = false, inactive_reason = $2 WHERE id = $1 AND active RETURNING id`, [id, b.motivo]);
  if (!r) throw new AppError(409, 'VOLUNTARIO_INATIVO', 'Voluntário não encontrado ou já inativo');
  await db.query(`UPDATE volunteer_signups s SET status = 'cancelado', updated_by = $2 FROM volunteer_shifts t
                   WHERE t.id = s.shift_id AND s.volunteer_id = $1 AND s.status = 'inscrito' AND t.shift_on >= (now() AT TIME ZONE $3)::date`, [id, nome(ctx), ctx.timezone]);
  await audit(db, ctx, { entity: 'volunteer', entityId: id, action: 'inativar_voluntario', reason: b.motivo });
  return { ok: true };
}
export async function voluntarios(db: Db, ctx: Ctx) {
  const { hoje } = await agora(db, ctx);
  const { rows } = await db.query(
    `SELECT v.id, v.name AS nome, v.areas, v.term_signed_on::text AS termo_assinado_em, v.term_valid_until::text AS termo_valido_ate, (v.term_valid_until - $1::date) AS dias_termo,
            coalesce((SELECT round(sum(extract(epoch FROM s.check_out - s.check_in)) / 3600.0, 1) FROM volunteer_signups s JOIN volunteer_shifts t ON t.id = s.shift_id
                       WHERE s.volunteer_id = v.id AND s.status = 'concluido' AND t.shift_on >= date_trunc('year', $1::date)), 0)::float AS horas_ano,
            (SELECT count(*)::int FROM volunteer_signups s JOIN volunteer_shifts t ON t.id = s.shift_id WHERE s.volunteer_id = v.id AND s.status = 'falta' AND t.shift_on >= $1::date - 90) AS faltas_90d
       FROM volunteers v WHERE v.active ORDER BY lower(v.name)`, [hoje]);
  return { voluntarios: rows.map((v) => ({ ...v, termo: v.dias_termo < 0 ? 'vencido' : v.dias_termo <= 30 ? 'a_vencer' : 'em_dia' })) };
}
export const turnoSchema = z.object({ area: z.enum(AREAS), local: texto(2, 80), data, inicio: hora, fim: hora, vagas: z.number().int().min(1).max(20) }).strict();
export async function criarTurno(db: Db, ctx: Ctx, b: z.infer<typeof turnoSchema>) {
  const { hoje } = await agora(db, ctx);
  if (b.data < hoje) throw new AppError(400, 'DATA_NO_PASSADO', 'O turno não pode ser no passado');
  if (b.data > somaDias(hoje, 90)) throw new AppError(400, 'DATA_LONGE', 'Monte a escala com até 90 dias de antecedência');
  if (b.fim <= b.inicio) throw new AppError(400, 'HORARIO_INVALIDO', 'O fim precisa ser depois do início');
  const [hi, mi] = b.inicio.split(':').map(Number); const [hf, mf] = b.fim.split(':').map(Number);
  if (hf * 60 + mf - (hi * 60 + mi) > 480) throw new AppError(400, 'TURNO_LONGO', 'O turno de voluntariado tem até 8 horas');
  const { rows: [r] } = await db.query(
    `INSERT INTO volunteer_shifts (tenant_id, area, place, shift_on, starts_at, ends_at, slots, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, b.area, b.local, b.data, b.inicio, b.fim, b.vagas, nome(ctx)]);
  await audit(db, ctx, { entity: 'volunteer_shift', entityId: r.id, action: 'criar_turno', diff: b });
  return { id: r.id as string };
}
export async function cancelarTurno(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`UPDATE volunteer_shifts SET cancelled = true WHERE id = $1 AND NOT cancelled AND shift_on >= (now() AT TIME ZONE $2)::date RETURNING id`, [id, ctx.timezone]);
  if (!r) throw new AppError(409, 'TURNO_NAO_CANCELAVEL', 'Turno não encontrado, já cancelado ou no passado');
  await db.query(`UPDATE volunteer_signups SET status = 'cancelado', updated_by = $2 WHERE shift_id = $1 AND status = 'inscrito'`, [id, nome(ctx)]);
  await audit(db, ctx, { entity: 'volunteer_shift', entityId: id, action: 'cancelar_turno' });
  return { ok: true };
}
export const listaTurnosSchema = z.object({ de: data.optional(), ate: data.optional() });
export async function turnos(db: Db, ctx: Ctx, q: z.infer<typeof listaTurnosSchema>) {
  const { hoje } = await agora(db, ctx);
  const de = q.de ?? hoje; const ate = q.ate ?? somaDias(de, 13);
  if (ate < de || Date.parse(ate) - Date.parse(de) > 62 * 86400_000) throw new AppError(400, 'PERIODO_INVALIDO', 'Período de até 62 dias');
  const { rows } = await db.query(
    `SELECT t.id, t.area, t.place AS local, t.shift_on::text AS data, to_char(t.starts_at, 'HH24:MI') AS inicio, to_char(t.ends_at, 'HH24:MI') AS fim, t.slots AS vagas, t.cancelled AS cancelado,
            coalesce(json_agg(json_build_object('id', s.id, 'voluntario_id', v.id, 'nome', v.name, 'situacao', s.status, 'entrada', s.check_in, 'saida', s.check_out) ORDER BY v.name)
              FILTER (WHERE s.id IS NOT NULL), '[]') AS inscritos
       FROM volunteer_shifts t LEFT JOIN volunteer_signups s ON s.shift_id = t.id AND s.status <> 'cancelado' LEFT JOIN volunteers v ON v.id = s.volunteer_id
      WHERE t.shift_on BETWEEN $1 AND $2 GROUP BY t.id ORDER BY t.shift_on, t.starts_at, t.area`, [de, ate]);
  return { de, ate, hoje, turnos: rows.map((t) => ({ ...t, livres: t.cancelado ? 0 : t.vagas - t.inscritos.length })) };
}
export const inscreverSchema = z.object({ voluntario_id: z.string().uuid() }).strict();
export async function inscrever(db: Db, ctx: Ctx, turnoId: string, b: z.infer<typeof inscreverSchema>) {
  const { hoje } = await agora(db, ctx);
  const { rows: [t] } = await db.query(`SELECT area, shift_on::text AS data, starts_at, ends_at, slots, cancelled FROM volunteer_shifts WHERE id = $1 FOR UPDATE`, [turnoId]);
  if (!t) throw new AppError(404, 'TURNO_NAO_ENCONTRADO', 'Turno não encontrado');
  if (t.cancelled || t.data < hoje) throw new AppError(409, 'TURNO_ENCERRADO', 'Turno cancelado ou já passou');
  const { rows: [v] } = await db.query(`SELECT name, areas, term_valid_until::text AS validade, active FROM volunteers WHERE id = $1`, [b.voluntario_id]);
  if (!v || !v.active) throw new AppError(404, 'VOLUNTARIO_NAO_ENCONTRADO', 'Voluntário ativo não encontrado');
  if (v.validade < t.data) throw new AppError(409, 'TERMO_VENCIDO', `O termo de ${v.name} vence antes do turno (${v.validade.split('-').reverse().join('/')}): renove antes`);
  if (!v.areas.includes(t.area)) throw new AppError(409, 'AREA_NAO_HABILITADA', `${v.name} não está habilitado(a) para esta área`);
  const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM volunteer_signups WHERE shift_id = $1 AND status <> 'cancelado'`, [turnoId]);
  if (n >= t.slots) throw new AppError(409, 'TURNO_LOTADO', 'Turno sem vagas');
  const { rows: [choque] } = await db.query(
    `SELECT to_char(t.starts_at, 'HH24:MI') AS inicio, t.area FROM volunteer_signups s JOIN volunteer_shifts t ON t.id = s.shift_id
      WHERE s.volunteer_id = $1 AND s.status <> 'cancelado' AND t.shift_on = $2 AND t.starts_at < $4 AND t.ends_at > $3 AND t.id <> $5`, [b.voluntario_id, t.data, t.starts_at, t.ends_at, turnoId]);
  if (choque) throw new AppError(409, 'CHOQUE_DE_HORARIO', `${v.name} já tem turno às ${choque.inicio} neste dia`);
  const { rows: [r] } = await db.query(
    `INSERT INTO volunteer_signups (tenant_id, shift_id, volunteer_id, signed_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, turnoId, b.voluntario_id, nome(ctx)]);
  if (!r) throw new AppError(409, 'JA_INSCRITO', `${v.name} já está neste turno`);
  await audit(db, ctx, { entity: 'volunteer_shift', entityId: turnoId, action: 'inscrever_voluntario', diff: { voluntario_id: b.voluntario_id } });
  return { id: r.id as string };
}
export const presencaSchema = z.object({ acao: z.enum(['entrada', 'saida', 'falta', 'cancelar']) }).strict();
export async function presenca(db: Db, ctx: Ctx, id: string, b: z.infer<typeof presencaSchema>) {
  const { hoje } = await agora(db, ctx);
  const { rows: [s] } = await db.query(
    `SELECT s.status, t.shift_on::text AS data FROM volunteer_signups s JOIN volunteer_shifts t ON t.id = s.shift_id WHERE s.id = $1 FOR UPDATE OF s`, [id]);
  if (!s) throw new AppError(404, 'INSCRICAO_NAO_ENCONTRADA', 'Inscrição não encontrada');
  const regra: Record<string, { de: string; ok: boolean; msg: string; sql: string }> = {
    entrada: { de: 'inscrito', ok: s.data === hoje, msg: 'A entrada é registrada no dia do turno', sql: `status = 'presente', check_in = now()` },
    saida: { de: 'presente', ok: true, msg: '', sql: `status = 'concluido', check_out = now()` },
    falta: { de: 'inscrito', ok: s.data <= hoje, msg: 'Falta só no dia do turno ou depois', sql: `status = 'falta'` },
    cancelar: { de: 'inscrito', ok: s.data >= hoje, msg: 'Turno que já passou não se cancela: registre a falta', sql: `status = 'cancelado'` },
  };
  const r = regra[b.acao];
  if (s.status !== r.de) throw new AppError(409, 'SITUACAO_INVALIDA', `A inscrição está ${s.status}`);
  if (!r.ok) throw new AppError(409, 'FORA_DO_DIA', r.msg);
  await db.query(`UPDATE volunteer_signups SET ${r.sql}, updated_by = $2 WHERE id = $1`, [id, nome(ctx)]);
  await audit(db, ctx, { entity: 'volunteer_signup', entityId: id, action: `presenca_${b.acao}`, oldStatus: s.status });
  return { ok: true };
}
export const horasSchema = z.object({ de: data, ate: data });
export async function horas(db: Db, q: z.infer<typeof horasSchema>) {
  if (q.ate < q.de || Date.parse(q.ate) - Date.parse(q.de) > 366 * 86400_000) throw new AppError(400, 'PERIODO_INVALIDO', 'Período de até 1 ano');
  const { rows } = await db.query(
    `SELECT v.name AS nome, t.area, count(*)::int AS turnos, round(sum(extract(epoch FROM s.check_out - s.check_in)) / 3600.0, 1)::float AS horas
       FROM volunteer_signups s JOIN volunteer_shifts t ON t.id = s.shift_id JOIN volunteers v ON v.id = s.volunteer_id
      WHERE s.status = 'concluido' AND t.shift_on BETWEEN $1 AND $2 GROUP BY v.name, t.area ORDER BY v.name, t.area`, [q.de, q.ate]);
  const porPessoa = new Map<string, any>();
  for (const r of rows) { const p = porPessoa.get(r.nome) ?? { nome: r.nome, horas: 0, turnos: 0, areas: [] }; p.horas = Math.round((p.horas + r.horas) * 10) / 10; p.turnos += r.turnos; p.areas.push(r); porPessoa.set(r.nome, p); }
  return { de: q.de, ate: q.ate, voluntarios: [...porPessoa.values()], total_horas: Math.round(rows.reduce((s, r) => s + r.horas, 0) * 10) / 10 };
}

// ------------------------------------------------------------------ refeitório (ADR-474 a ADR-476)
export const JANELAS = { cafe: ['06:00', '09:30'], almoco: ['11:00', '14:30'], jantar: ['17:30', '20:30'], ceia: ['00:00', '03:00'] } as const;
type Refeicao = keyof typeof JANELAS;
export const refeicaoDaHora = (h: string) => (Object.entries(JANELAS).find(([, [a, b]]) => h >= a && h <= b)?.[0] as Refeicao | undefined) ?? null;
export const refeicaoSchema = z.object({
  cracha: z.string().trim().toUpperCase().regex(/^CRA-?\d{6}$/, 'crachá no formato CRA-000000').transform((s) => s.replace(/^CRA-?/, 'CRA-')).optional(),
  convidado: z.object({ nome: texto(3, 120), setor: texto(2, 80), motivo: texto(5, 200) }).strict().optional(),
  refeicao: z.enum(['cafe', 'almoco', 'jantar', 'ceia']).optional(), motivo_fora: texto(5, 200).optional(),
}).strict();
export async function registrarRefeicao(db: Db, ctx: Ctx, b: z.infer<typeof refeicaoSchema>) {
  if (!!b.cracha === !!b.convidado) throw new AppError(400, 'CRACHA_OU_CONVIDADO', 'Informe o crachá ou os dados do convidado');
  if (b.convidado && !operador(ctx)) throw new AppError(403, 'SO_RECEPCAO', 'Refeição de terceiro ou visitante só pela recepção ou administração');
  const { hoje, hora: h } = await agora(db, ctx);
  const atual = refeicaoDaHora(h);
  const refeicao = b.refeicao ?? atual;
  if (!refeicao) throw new AppError(409, 'FORA_DO_HORARIO', `O refeitório não serve agora (${h}). Café 06:00–09:30, almoço 11:00–14:30, jantar 17:30–20:30, ceia 00:00–03:00`);
  const fora = refeicao !== atual;
  if (fora && (!operador(ctx) || !b.motivo_fora)) throw new AppError(403, 'LANCAMENTO_FORA_DO_HORARIO', 'Lançamento fora do horário só pela recepção ou administração, com o motivo');
  let badge: string | null = null; let pessoa: string; let setor: string;
  if (b.cracha) {
    const { rows: [c] } = await db.query(`SELECT id, person, sector, status, valid_until::text AS validade FROM staff_badges WHERE code = $1`, [b.cracha]);
    if (!c) throw new AppError(404, 'CRACHA_NAO_ENCONTRADO', 'Crachá não encontrado');
    if (c.status !== 'ativo' || c.validade < hoje) throw new AppError(409, 'CRACHA_INVALIDO', `Crachá ${c.status !== 'ativo' ? c.status : 'vencido'}: procure a recepção`);
    const { rows: [ja] } = await db.query(`SELECT to_char(registered_at AT TIME ZONE $4, 'HH24:MI') AS h FROM staff_meals WHERE badge_id = $1 AND served_on = $2 AND meal = $3`, [c.id, hoje, refeicao, ctx.timezone]);
    if (ja) throw new AppError(409, 'REFEICAO_JA_SERVIDA', `${c.person} já fez esta refeição hoje (às ${ja.h})`);
    badge = c.id; pessoa = c.person; setor = c.sector;
  } else { pessoa = b.convidado!.nome; setor = b.convidado!.setor; }
  const { rows: [r] } = await db.query(
    `INSERT INTO staff_meals (tenant_id, served_on, meal, badge_id, person, sector, guest_reason, late_reason, registered_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, hoje, refeicao, badge, pessoa, setor, b.convidado?.motivo ?? null, fora ? b.motivo_fora : null, nome(ctx)]);
  if (fora || b.convidado) await audit(db, ctx, { entity: 'staff_meal', entityId: r.id, action: b.convidado ? 'refeicao_convidado' : 'refeicao_fora_do_horario', reason: b.convidado?.motivo ?? b.motivo_fora });
  return { id: r.id as string, pessoa, setor, refeicao };
}
export const painelSchema = z.object({ dia: data.optional() });
export async function painelRefeitorio(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const { hoje, hora: h } = await agora(db, ctx);
  const dia = q.dia ?? hoje;
  const { rows: porRef } = await db.query(
    `SELECT meal AS refeicao, count(*)::int AS servidas, count(*) FILTER (WHERE badge_id IS NULL)::int AS convidados FROM staff_meals WHERE served_on = $1 GROUP BY meal`, [dia]);
  const { rows: porSetor } = await db.query(
    `SELECT sector AS setor, count(*)::int AS servidas FROM staff_meals WHERE served_on = $1 GROUP BY sector ORDER BY 2 DESC, 1 LIMIT 30`, [dia]);
  const { rows: prev } = await db.query(
    `SELECT meal AS refeicao, round(count(*)::numeric / 4)::int AS previsao FROM staff_meals WHERE served_on IN ($1::date - 7, $1::date - 14, $1::date - 21, $1::date - 28) GROUP BY meal`, [dia]);
  const { rows: ultimas } = await db.query(
    `SELECT person AS pessoa, sector AS setor, meal AS refeicao, badge_id IS NULL AS convidado, late_reason IS NOT NULL AS fora_do_horario, registered_at AS em
       FROM staff_meals WHERE served_on = $1 ORDER BY registered_at DESC LIMIT 15`, [dia]);
  const refeicoes = (Object.keys(JANELAS) as Refeicao[]).map((k) => ({ refeicao: k, janela: JANELAS[k].join('–'), servidas: porRef.find((r) => r.refeicao === k)?.servidas ?? 0,
    convidados: porRef.find((r) => r.refeicao === k)?.convidados ?? 0, previsao: prev.find((r) => r.refeicao === k)?.previsao ?? 0 }));
  return { dia, agora: dia === hoje ? refeicaoDaHora(h) : null, refeicoes, por_setor: porSetor, ultimas, total: refeicoes.reduce((s, r) => s + r.servidas, 0) };
}

// ------------------------------------------------------------------ empréstimos (ADR-477, ADR-478)
const TIPOS = ['cadeira_rodas', 'andador', 'muleta', 'cobertor', 'travesseiro', 'carregador', 'cadeira_acompanhante', 'outro'] as const;
export const itemSchema = z.object({ codigo: z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9-]{2,12}$/, 'código de 2 a 12 letras, números ou hífen')), tipo: z.enum(TIPOS),
  descricao: texto(2, 120).optional() }).strict();
export async function criarItem(db: Db, ctx: Ctx, b: z.infer<typeof itemSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO loan_items (tenant_id, code, kind, description, updated_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, code) DO NOTHING RETURNING id`,
    [ctx.tenantId, b.codigo, b.tipo, b.descricao ?? null, nome(ctx)]);
  if (!r) throw new AppError(409, 'ITEM_EXISTENTE', `O item ${b.codigo} já existe`);
  await audit(db, ctx, { entity: 'loan_item', entityId: r.id, action: 'criar_item', diff: b });
  return { id: r.id as string };
}
export async function itens(db: Db) {
  const { rows } = await db.query(
    `SELECT i.id, i.code AS codigo, i.kind AS tipo, i.description AS descricao, i.status AS situacao, i.status_note AS obs,
            l.id AS emprestimo_id, l.borrower AS responsavel, l.relation AS relacao, l.location AS local, l.lent_at AS desde, l.due_at AS prazo, l.due_at < now() AS atrasado
       FROM loan_items i LEFT JOIN item_loans l ON l.item_id = i.id AND l.returned_at IS NULL
      WHERE i.status <> 'inativo' OR l.id IS NOT NULL ORDER BY i.kind, i.code`);
  return { itens: rows.map((i) => ({ ...i, situacao: i.emprestimo_id ? 'emprestado' : i.situacao })) };
}
export const emprestarSchema = z.object({ responsavel: texto(3, 120), relacao: z.enum(['paciente', 'acompanhante', 'visitante']),
  doc_final: z.string().trim().regex(/^[0-9A-Za-z]{4}$/, 'os 4 últimos caracteres do documento'), local: texto(2, 80), horas: z.number().int().min(1).max(720) }).strict();
export async function emprestar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof emprestarSchema>) {
  const { rows: [i] } = await db.query(`SELECT code, status FROM loan_items WHERE id = $1 FOR UPDATE`, [id]);
  if (!i) throw new AppError(404, 'ITEM_NAO_ENCONTRADO', 'Item não encontrado');
  if (i.status !== 'disponivel') throw new AppError(409, 'ITEM_INDISPONIVEL', `O item ${i.code} está em ${i.status}`);
  const { rows: [l] } = await db.query(`SELECT borrower FROM item_loans WHERE item_id = $1 AND returned_at IS NULL`, [id]);
  if (l) throw new AppError(409, 'ITEM_EMPRESTADO', `O item ${i.code} está com ${l.borrower}`);
  const { rows: [r] } = await db.query(
    `INSERT INTO item_loans (tenant_id, item_id, borrower, relation, doc_last4, location, due_at, lent_by) VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(hours => $7), $8) RETURNING id, due_at`,
    [ctx.tenantId, id, b.responsavel, b.relacao, b.doc_final.toUpperCase(), b.local, b.horas, nome(ctx)]);
  await audit(db, ctx, { entity: 'loan_item', entityId: id, action: 'emprestar_item', diff: { codigo: i.code, relacao: b.relacao, horas: b.horas } });
  return { id: r.id as string, prazo: r.due_at };
}
export const devolverItemSchema = z.object({ estado: z.enum(['ok', 'danificado', 'nao_devolvido']), obs: texto(5, 300).optional() }).strict();
export async function devolverItem(db: Db, ctx: Ctx, id: string, b: z.infer<typeof devolverItemSchema>) {
  if (b.estado !== 'ok' && !b.obs) throw new AppError(400, 'OBS_OBRIGATORIA', 'Descreva o dano ou o que aconteceu com o item');
  const { rows: [l] } = await db.query(`SELECT l.id FROM item_loans l WHERE l.item_id = $1 AND l.returned_at IS NULL FOR UPDATE`, [id]);
  if (!l) throw new AppError(409, 'ITEM_NAO_EMPRESTADO', 'Este item não está emprestado');
  await db.query(`UPDATE item_loans SET returned_at = now(), returned_reg_by = $2, condition = $3, return_note = $4 WHERE id = $1`, [l.id, nome(ctx), b.estado, b.obs ?? null]);
  if (b.estado !== 'ok') await db.query(`UPDATE loan_items SET status = $2, status_note = $3, updated_by = $4 WHERE id = $1`,
    [id, b.estado === 'danificado' ? 'manutencao' : 'inativo', b.estado === 'danificado' ? `danificado: ${b.obs}` : `não devolvido: ${b.obs}`, nome(ctx)]);
  await audit(db, ctx, { entity: 'loan_item', entityId: id, action: 'devolver_item', newStatus: b.estado, reason: b.obs });
  return { ok: true, situacao: b.estado === 'ok' ? 'disponivel' : b.estado === 'danificado' ? 'manutencao' : 'inativo' };
}
export const liberarSchema = z.object({ obs: texto(5, 200) }).strict();
export async function liberarItem(db: Db, ctx: Ctx, id: string, b: z.infer<typeof liberarSchema>) {
  const { rows: [r] } = await db.query(`UPDATE loan_items SET status = 'disponivel', status_note = NULL, updated_by = $2 WHERE id = $1 AND status = 'manutencao' RETURNING id`, [id, nome(ctx)]);
  if (!r) throw new AppError(409, 'ITEM_NAO_EM_MANUTENCAO', 'O item não está em manutenção');
  await audit(db, ctx, { entity: 'loan_item', entityId: id, action: 'liberar_item', reason: b.obs });
  return { ok: true };
}
export async function historicoItem(db: Db, id: string) {
  const { rows } = await db.query(
    `SELECT borrower AS responsavel, relation AS relacao, location AS local, lent_at AS de, returned_at AS ate, due_at AS prazo, condition AS estado, return_note AS obs
       FROM item_loans WHERE item_id = $1 ORDER BY lent_at DESC LIMIT 30`, [id]);
  return { historico: rows };
}

// ------------------------------------------------------------------ resumo (ADR-479)
export async function resumo(db: Db, ctx: Ctx) {
  const { hoje } = await agora(db, ctx);
  const { rows: [r] } = await db.query(
    `SELECT (SELECT count(*)::int FROM volunteers WHERE active) AS voluntarios_ativos,
            (SELECT count(*)::int FROM volunteers WHERE active AND term_valid_until < $1::date) AS termos_vencidos,
            (SELECT count(*)::int FROM volunteers WHERE active AND term_valid_until BETWEEN $1::date AND $1::date + 30) AS termos_a_vencer,
            (SELECT count(*)::int FROM volunteer_shifts WHERE shift_on = $1::date AND NOT cancelled) AS turnos_hoje,
            (SELECT coalesce(sum(greatest(t.slots - (SELECT count(*) FROM volunteer_signups s WHERE s.shift_id = t.id AND s.status <> 'cancelado'), 0)), 0)::int
               FROM volunteer_shifts t WHERE NOT t.cancelled AND t.shift_on BETWEEN $1::date AND $1::date + 6) AS vagas_7_dias,
            (SELECT count(*)::int FROM staff_meals WHERE served_on = $1::date) AS refeicoes_hoje,
            (SELECT count(*)::int FROM item_loans WHERE returned_at IS NULL) AS emprestimos_abertos,
            (SELECT count(*)::int FROM item_loans WHERE returned_at IS NULL AND due_at < now()) AS emprestimos_atrasados,
            (SELECT count(*)::int FROM loan_items WHERE status = 'manutencao') AS itens_manutencao`, [hoje]);
  return { ...r, atencao: r.termos_vencidos + r.emprestimos_atrasados };
}
