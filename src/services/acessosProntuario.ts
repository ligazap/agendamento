/**
 * Quem acessou o prontuário (ADR-692). A auditoria guarda o que mudou; aqui fica quem só abriu e leu.
 *  - Toda leitura do prontuário, da ficha, da linha do tempo, de um documento anexado ou de um módulo clínico do paciente é
 *    registrada, com o vínculo encontrado. Reabrir a mesma tela em até 15 minutos não gera outro registro.
 *  - Prontuário de paciente sem vínculo pede justificativa (428), que vale 12 horas para aquela pessoa e aquele paciente. Vínculo:
 *    agendamento na janela (padrão 90 dias para trás; para a frente, qualquer data) ou pronto-atendimento em aberto. O login ligado
 *    a um profissional precisa do agendamento com ele, ou de um atendimento hoje. Chave de API não responde: só registra.
 *  - Avisos ao administrador: muitos prontuários no dia, muitas justificativas, o próprio prontuário, o de um colega e madrugada
 *    sem vínculo. São indícios para conferir, não prova de irregularidade.
 */
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { withTenantTx, type Db } from '../db.js';
import { unidadeDe, type Ctx, type Role } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

export const TELAS = { prontuario: 'Prontuário', ficha: 'Ficha do paciente', linha_do_tempo: 'Linha do tempo', documento: 'Documento anexado', modulo: 'Módulo clínico' } as const;
export const MOTIVOS = { atendimento: 'Vou atender ou apoiar o atendimento', administrativo: 'Agendamento ou recepção', faturamento: 'Faturamento ou auditoria de conta',
  auditoria: 'Auditoria, qualidade ou comissão', pedido_paciente: 'Pedido do paciente', outro: 'Outro' } as const;
export const VINCULOS = { profissional: 'Paciente do profissional', agenda: 'Paciente com agendamento', pronto_atendimento: 'No pronto-atendimento',
  justificado: 'Justificado', sem_vinculo: 'Sem vínculo' } as const;
type Tela = keyof typeof TELAS;
type Vinculo = keyof typeof VINCULOS;

const PADRAO = { exigir_justificativa: true, dias_vinculo: 90, limite_dia: 50, limite_justificativas: 5 };
export const configSchema = z.object({
  exigir_justificativa: z.boolean(),
  dias_vinculo: z.number().int().min(1).max(730),
  limite_dia: z.number().int().min(5).max(1000),
  limite_justificativas: z.number().int().min(1).max(200),
}).strict();
export const justificarSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  motivo: z.enum(Object.keys(MOTIVOS) as [keyof typeof MOTIVOS]),
  descricao: z.string().trim().min(5, 'Escreva o motivo do acesso (5 letras ou mais)').max(300),
}).strict();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
export const listaSchema = z.object({
  de: dia.optional(), ate: dia.optional(),
  prontuario: z.string().trim().max(40).optional(),
  pessoa: z.string().trim().max(80).optional(),
  vinculo: z.enum(Object.keys(VINCULOS) as [Vinculo]).optional(),
}).refine((q) => !q.de || !q.ate || q.de <= q.ate, { message: 'a data inicial vem antes da final', path: ['ate'] });
export const revisarSchema = z.object({ chave: z.string().min(10).max(200), conclusao: z.enum(['esperado', 'apurar']), observacao: z.string().trim().min(5).max(500) }).strict();

// ------------------------------------------------------------------ registrar

type Ref = { id?: string; prontuario?: string };
const MIN_REPETE = 15, HORAS_JUSTIFICATIVA = 12;

async function situacao(db: Db, ctx: Ctx, ref: Ref, tela: Tela, detalhe: string | null) {
  const { rows: [r] } = await db.query(
    `WITH pac AS (SELECT id, medical_record FROM patients_data WHERE id = $1::uuid OR ($1::uuid IS NULL AND medical_record = upper($2))),
          cfg AS (SELECT coalesce(max(bond_days), $7::int) AS dias, coalesce(bool_and(require_reason), true) AS exige FROM record_access_settings),
          eu AS (SELECT professional_id AS prof FROM users WHERE $3 = 'user' AND id::text = $4)
     SELECT pac.id, pac.medical_record AS prontuario, cfg.exige, (SELECT prof FROM eu) AS prof,
            EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = pac.id AND a.status NOT IN ('cancelado','reagendado')
                       AND a.start_at > now() - make_interval(days => cfg.dias)) AS agenda,
            EXISTS (SELECT 1 FROM appointments a, eu WHERE a.patient_id = pac.id AND a.professional_id = eu.prof AND a.status NOT IN ('cancelado','reagendado')
                       AND a.start_at > now() - make_interval(days => cfg.dias)) AS meu,
            EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = pac.id AND a.status NOT IN ('cancelado','reagendado')
                       AND (a.start_at AT TIME ZONE $8)::date = (now() AT TIME ZONE $8)::date) AS hoje,
            EXISTS (SELECT 1 FROM emergency_visits v WHERE v.patient_id = pac.id AND v.status IN ('aguardando_triagem','aguardando_atendimento','em_atendimento','em_observacao')) AS pa,
            (SELECT json_build_object('kind', j.reason_kind, 'reason', j.reason) FROM record_accesses j
              WHERE j.patient_id = pac.id AND j.actor_id = $4 AND j.bond = 'justificado' AND j.created_at > now() - make_interval(hours => ${HORAS_JUSTIFICATIVA})
              ORDER BY j.created_at DESC LIMIT 1) AS just,
            EXISTS (SELECT 1 FROM record_accesses x WHERE x.patient_id = pac.id AND x.actor_id = $4 AND x.screen = $5 AND x.detail IS NOT DISTINCT FROM $6
                       AND x.created_at > now() - make_interval(mins => ${MIN_REPETE})) AS recente
       FROM pac, cfg`,
    [ref.id ?? null, ref.prontuario ?? null, ctx.actorType, ctx.actorId, tela, detalhe, PADRAO.dias_vinculo, ctx.timezone]);
  if (!r) return null;
  // login ligado a um profissional: vale o paciente dele; sem ligação (recepção, farmácia…), o paciente do hospital
  const vinculo: Vinculo = r.meu ? 'profissional' : r.pa ? 'pronto_atendimento' : (r.prof ? r.hoje : r.agenda) ? 'agenda' : r.just ? 'justificado' : 'sem_vinculo';
  return { id: r.id as string, prontuario: r.prontuario as string, exige: r.exige as boolean, recente: r.recente as boolean, vinculo,
           just: r.just as { kind: string; reason: string } | null };
}

const gravar = (db: Db, ctx: Ctx, pacId: string, tela: Tela, detalhe: string | null, vinculo: Vinculo, just?: { kind: string; reason: string } | null) => db.query(
  `INSERT INTO record_accesses (tenant_id, patient_id, actor_type, actor_id, actor_name, role, screen, detail, bond, reason_kind, reason, ip, branch_id)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, CASE WHEN current_setting('app.branch_scope', true) ~ '^[0-9a-f-]{36}$' THEN current_setting('app.branch_scope', true)::uuid END)`,
  [ctx.tenantId, pacId, ctx.actorType, ctx.actorId, ctx.actorName, ctx.role, tela, detalhe, vinculo,
   vinculo === 'justificado' ? just!.kind : null, vinculo === 'justificado' ? just!.reason : null, ctx.ip || null]);

export async function registrar(db: Db, ctx: Ctx, ref: Ref, tela: Tela, detalhe: string | null = null) {
  const s = await situacao(db, ctx, ref, tela, detalhe);
  if (!s) return;   // paciente inexistente: a própria rota responde 404
  if (tela === 'prontuario' && s.vinculo === 'sem_vinculo' && s.exige && ctx.actorType === 'user')
    throw new AppError(428, 'JUSTIFICATIVA_NECESSARIA', 'Este paciente não tem atendimento recente com você ou com o hospital. Informe o motivo do acesso', { prontuario: s.prontuario });
  if (!s.recente) await gravar(db, ctx, s.id, tela, detalhe, s.vinculo, s.just);
}

export async function justificar(db: Db, ctx: Ctx, b: z.infer<typeof justificarSchema>) {
  const s = await situacao(db, ctx, { prontuario: b.prontuario }, 'prontuario', null);
  if (!s) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (s.vinculo !== 'sem_vinculo') return { prontuario: s.prontuario, necessaria: false };
  await gravar(db, ctx, s.id, 'prontuario', null, 'justificado', { kind: b.motivo, reason: b.descricao });
  return { prontuario: s.prontuario, necessaria: true, vale_horas: HORAS_JUSTIFICATIVA };
}

// ------------------------------------------------------------------ antes das rotas de leitura

/** Caminho da API → de quem é o prontuário e que tela é. Rota nova que lê o prontuário de um paciente entra aqui. */
export function leitura(caminho: string, query: Record<string, unknown>): { ref: Ref; tela: Tela; detalhe: string | null } | null {
  const prontuario = typeof query.prontuario === 'string' ? query.prontuario.trim().slice(0, 40) : '';
  if (/^\/records(\/timeline|\/vital-signs|\/forms)?$/.test(caminho)) return prontuario ? { ref: { prontuario }, tela: 'prontuario', detalhe: null } : null;
  const mod = caminho.match(/^\/([a-z0-9-]+)\/patient$/);
  if (mod) return prontuario ? { ref: { prontuario }, tela: 'modulo', detalhe: mod[1] } : null;
  const pac = caminho.match(/^\/patients\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(ficha|linha-do-tempo|anexos\/([0-9a-f-]{36}))$/i);
  if (!pac) return null;
  return { ref: { id: pac[1] }, tela: pac[2] === 'ficha' ? 'ficha' : pac[2] === 'linha-do-tempo' ? 'linha_do_tempo' : 'documento', detalhe: pac[3] ?? null };
}

const PAPEIS: Role[] = ['recepcao', 'farmacia', 'faturamento', 'admin', 'suporte'];
/** Evita ir ao banco de novo na mesma tela: o prontuário faz três leituras juntas, e reabrir em 15 minutos não gera registro. */
const recentes = new Map<string, { em: number; p: Promise<void> }>();
const esquecer = (inicio: string) => { for (const k of recentes.keys()) if (k.startsWith(inicio)) recentes.delete(k); };

export async function registrarLeitura(req: Request, _res: Response, next: NextFunction) {
  const l = req.method === 'GET' && PAPEIS.includes(req.ctx?.role) ? leitura(req.path, req.query as Record<string, unknown>) : null;
  if (!l) return next();
  const ctx = req.ctx, agora = Date.now();
  const k = [ctx.tenantId, ctx.actorId, l.tela, l.detalhe ?? '', l.ref.id ?? l.ref.prontuario!.toUpperCase()].join('|');
  let r = recentes.get(k);
  if (!r || agora - r.em > MIN_REPETE * 60_000) {
    if (recentes.size > 5000) for (const [x, v] of recentes) if (agora - v.em > MIN_REPETE * 60_000 || recentes.size > 5000) recentes.delete(x);
    r = { em: agora, p: withTenantTx(ctx.tenantId, (db) => registrar(db, ctx, l.ref, l.tela, l.detalhe), 'acesso ao prontuário', unidadeDe(ctx)) };
    recentes.set(k, r);
  }
  try { await r.p; next(); } catch (e) {
    if (recentes.get(k) === r) recentes.delete(k);
    if (e instanceof AppError) return next(e);
    // falha do registro não pode impedir o atendimento: segue, e o erro fica no log do servidor
    console.error('[acesso ao prontuário] registro falhou:', (e as Error).message);
    next();
  }
}

// ------------------------------------------------------------------ regras

export async function config(db: Db) {
  const { rows: [r] } = await db.query(`SELECT * FROM record_access_settings`);
  return r ? { exigir_justificativa: r.require_reason as boolean, dias_vinculo: r.bond_days as number, limite_dia: r.daily_limit as number,
               limite_justificativas: r.reason_limit as number, alterado_por: r.updated_by as string, alterado_em: r.updated_at as Date } : { ...PADRAO, alterado_por: null, alterado_em: null };
}
export async function salvarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const antes = await config(db);
  await db.query(
    `INSERT INTO record_access_settings (tenant_id, require_reason, bond_days, daily_limit, reason_limit, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (tenant_id) DO UPDATE SET require_reason = $2, bond_days = $3, daily_limit = $4, reason_limit = $5, updated_by = $6, updated_at = now()`,
    [ctx.tenantId, b.exigir_justificativa, b.dias_vinculo, b.limite_dia, b.limite_justificativas, `${ctx.actorName} (${ctx.role})`]);
  const { alterado_por: _p, alterado_em: _e, ...de } = antes;
  await audit(db, ctx, { entity: 'record_access_settings', entityId: ctx.tenantId, action: 'regras_de_acesso', diff: { de, para: b } });
  esquecer(`${ctx.tenantId}|`);
  return config(db);
}

// ------------------------------------------------------------------ avisos

const NOME = (c: string) => `regexp_replace(translate(lower(btrim(${c})), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '\\s+', ' ', 'g')`;
/** Avisos dos últimos `dias` dias ($1 = fuso). Só pessoas (login): a chave de API de uma estação não diz quem estava nela. */
export const alertasSql = (dias: number) => `
  WITH cfg AS (SELECT coalesce(max(daily_limit), ${PADRAO.limite_dia}) AS lim, coalesce(max(reason_limit), ${PADRAO.limite_justificativas}) AS just FROM record_access_settings),
  ac AS (SELECT r.*, (r.created_at AT TIME ZONE $1)::date AS dia, extract(hour FROM r.created_at AT TIME ZONE $1) AS hora
           FROM record_accesses r WHERE r.actor_type = 'user' AND r.screen = 'prontuario' AND r.created_at > now() - interval '${dias} days'),
  av AS (
    SELECT 'volume' AS tipo, actor_id, max(actor_name) AS pessoa, dia, NULL::uuid AS patient_id, count(DISTINCT patient_id)::int AS n
      FROM ac GROUP BY actor_id, dia HAVING count(DISTINCT patient_id) > (SELECT lim FROM cfg)
    UNION ALL
    SELECT 'justificativas', actor_id, max(actor_name), dia, NULL, count(DISTINCT patient_id)::int
      FROM ac WHERE bond = 'justificado' GROUP BY actor_id, dia HAVING count(DISTINCT patient_id) >= (SELECT just FROM cfg)
    UNION ALL
    SELECT 'madrugada', actor_id, max(actor_name), dia, NULL, count(DISTINCT patient_id)::int
      FROM ac WHERE bond IN ('justificado','sem_vinculo') AND (hora >= 22 OR hora < 6) GROUP BY actor_id, dia
    UNION ALL
    SELECT CASE WHEN u.id::text = ac.actor_id THEN 'proprio' ELSE 'colega' END, ac.actor_id, max(ac.actor_name), ac.dia, ac.patient_id, count(*)::int
      FROM ac JOIN patients_data p ON p.id = ac.patient_id JOIN users u ON ${NOME('u.name')} = ${NOME('p.name')} AND position(' ' in btrim(u.name)) > 0
     WHERE (u.id::text = ac.actor_id OR (u.active AND ac.bond IN ('justificado','sem_vinculo')))
     GROUP BY 1, ac.actor_id, ac.dia, ac.patient_id)
  SELECT av.*, concat_ws(':', av.tipo, av.actor_id, av.dia, av.patient_id) AS chave FROM av`;

export async function alertas(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT a.tipo, a.pessoa, a.dia::text AS dia, a.n, a.chave, p.name AS paciente, p.medical_record AS prontuario, r.outcome, r.note, r.reviewed_by, r.reviewed_at
       FROM (${alertasSql(30)}) a LEFT JOIN patients_data p ON p.id = a.patient_id LEFT JOIN record_access_reviews r ON r.alert_key = a.chave
      ORDER BY (r.id IS NOT NULL), a.dia DESC, a.pessoa LIMIT 200`, [ctx.timezone]);
  return rows.map((r: any) => ({ tipo: r.tipo as string, chave: r.chave as string, pessoa: r.pessoa as string, dia: r.dia as string, quantidade: r.n as number,
    paciente: r.prontuario ? { nome: r.paciente as string, prontuario: r.prontuario as string } : null,
    revisao: r.outcome ? { conclusao: r.outcome as string, observacao: r.note as string, por: r.reviewed_by as string, em: r.reviewed_at as Date } : null }));
}
export async function revisar(db: Db, ctx: Ctx, b: z.infer<typeof revisarSchema>) {
  const a = (await alertas(db, ctx)).find((x) => x.chave === b.chave);
  if (!a) throw new AppError(404, 'AVISO_NAO_ENCONTRADO', 'Aviso não encontrado nos últimos 30 dias');
  await db.query(
    `INSERT INTO record_access_reviews (tenant_id, alert_key, outcome, note, reviewed_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (tenant_id, alert_key) DO UPDATE SET outcome = $3, note = $4, reviewed_by = $5, reviewed_at = now()`,
    [ctx.tenantId, b.chave, b.conclusao, b.observacao, `${ctx.actorName} (${ctx.role})`]);
  await audit(db, ctx, { entity: 'record_access_alert', entityId: b.chave, action: 'aviso_conferido', oldStatus: a.revisao?.conclusao ?? null, newStatus: b.conclusao, reason: b.observacao });
  return { alertas: await alertas(db, ctx) };
}

// ------------------------------------------------------------------ consultar

const view = (r: any) => ({
  em: r.created_at as Date, pessoa: r.actor_name as string, papel: r.role as string, chave_api: r.actor_type === 'api_key',
  tela: TELAS[r.screen as Tela], detalhe: r.screen === 'modulo' ? r.detail as string : null,
  vinculo: r.bond as Vinculo, vinculo_nome: VINCULOS[r.bond as Vinculo],
  unidade: (r.unidade ?? null) as string | null,
  justificativa: r.reason ? { motivo: MOTIVOS[r.reason_kind as keyof typeof MOTIVOS], descricao: r.reason as string } : null,
});
const LIMITE = 300;
export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `SELECT r.*, un.name AS unidade, p.name AS paciente, p.medical_record, count(*) OVER ()::int AS total, count(*) FILTER (WHERE r.bond IN ('justificado','sem_vinculo')) OVER ()::int AS fora
       FROM record_accesses r JOIN patients_data p ON p.id = r.patient_id LEFT JOIN branches un ON un.id = r.branch_id AND tem_unidades(r.tenant_id)
      WHERE r.created_at >= (coalesce($2::date, (now() AT TIME ZONE $1)::date - 6)::timestamp AT TIME ZONE $1)
        AND r.created_at < ((coalesce($3::date, (now() AT TIME ZONE $1)::date) + 1)::timestamp AT TIME ZONE $1)
        AND ($4 = '' OR upper(p.medical_record) = upper($4))
        AND ($5 = '' OR position(lower($5) in lower(r.actor_name)) > 0)
        AND ($6::text IS NULL OR r.bond = $6)
      ORDER BY r.created_at DESC LIMIT ${LIMITE}`, [ctx.timezone, q.de ?? null, q.ate ?? null, q.prontuario ?? '', q.pessoa ?? '', q.vinculo ?? null]);
  return { total: rows[0]?.total ?? 0, fora_do_vinculo: rows[0]?.fora ?? 0, limite: LIMITE,
           acessos: rows.map((r: any) => ({ ...view(r), paciente: { nome: r.paciente as string, prontuario: r.medical_record as string } })) };
}
/** Para o relatório do titular (LGPD, art. 19): quem abriu o prontuário dele. */
export async function doPaciente(db: Db, patientId: string) {
  const { rows } = await db.query(`SELECT * FROM record_accesses WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 300`, [patientId]);
  return rows.map(view).map((x) => ({ em: x.em, por: x.pessoa, papel: x.papel, tela: x.tela, motivo: x.justificativa ? `${x.justificativa.motivo}: ${x.justificativa.descricao}` : x.vinculo_nome }));
}
