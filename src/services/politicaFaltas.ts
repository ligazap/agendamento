/**
 * Política de faltas (ADR-160).
 *  - Uma política ativa por hospital: N faltas em X dias. Com o paciente acima do limite, o bot do WhatsApp e o portal
 *    não marcam sozinhos (a busca de horários do canal automático volta bloqueada e a marcação dá 403); a recepção marca
 *    normalmente e vê a situação na busca de horários.
 *  - A recepção libera o paciente com um motivo: as faltas anteriores à liberação deixam de contar.
 *  - A remarcação pelo bot não é barrada (remarcar evita uma nova falta).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const politicaSchema = z.object({ faltas: z.number().int().min(1).max(20), dias: z.number().int().min(30).max(730) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });
export const liberarSchema = z.object({ prontuario: z.string().trim().min(1).max(40), motivo: z.string().trim().min(5).max(300) }).strict();

const view = (r: any) => r && ({ id: r.id as string, faltas: r.no_shows as number, dias: r.days as number, ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });

async function ativa(db: Db) {
  const { rows: [r] } = await db.query(`SELECT * FROM no_show_policies WHERE active`);
  return r ?? null;
}

export type Situacao = { faltas: number; limite: number; dias: number; bloqueado: boolean; liberado_em: Date | null };

/** Faltas do paciente na janela da política, sem as anteriores à última liberação. Sem política, null. */
export async function situacao(db: Db, patientId: string): Promise<Situacao | null> {
  const pol = await ativa(db);
  if (!pol) return null;
  const { rows: [s] } = await db.query(
    `WITH l AS (SELECT max(released_at) AS lib FROM no_show_releases WHERE patient_id = $1)
     SELECT l.lib, (SELECT count(*)::int FROM appointments a WHERE a.patient_id = $1 AND a.status = 'faltou' AND a.start_at <= now()
                      AND a.start_at > greatest(now() - make_interval(days => $2), coalesce(l.lib, '-infinity'::timestamptz))) AS n
       FROM l`, [patientId, pol.days]);
  return { faltas: s.n, limite: pol.no_shows, dias: pol.days, bloqueado: s.n >= pol.no_shows, liberado_em: s.lib };
}

export const mensagem = (s: Situacao) =>
  `Por causa de ${s.faltas} falta(s) nos últimos ${s.dias} dias, a marcação deste paciente é feita pela recepção.`;

/** Canal automático (bot e portal): barra a marcação do paciente acima do limite. */
export async function verificar(db: Db, ctx: Ctx, patientId: string) {
  if (!ctx.isBot) return;
  const s = await situacao(db, patientId);
  if (s?.bloqueado) throw new AppError(403, 'BLOQUEIO_POR_FALTAS', mensagem(s), { faltas: s.faltas, limite: s.limite, dias: s.dias });
}

export async function painel(db: Db) {
  const pol = await ativa(db);
  const { rows: hist } = await db.query(`SELECT * FROM no_show_policies WHERE NOT active ORDER BY deactivated_at DESC LIMIT 10`);
  const { rows: bloq } = pol ? await db.query(
    `WITH lib AS (SELECT patient_id, max(released_at) AS lib FROM no_show_releases GROUP BY patient_id)
     SELECT a.patient_id, p.name, p.medical_record, count(*)::int AS faltas, max(a.start_at) AS ultima
       FROM appointments a JOIN patients p ON p.id = a.patient_id LEFT JOIN lib ON lib.patient_id = a.patient_id
      WHERE a.status = 'faltou' AND a.start_at <= now()
        AND a.start_at > greatest(now() - make_interval(days => $1), coalesce(lib.lib, '-infinity'::timestamptz))
      GROUP BY 1, 2, 3 HAVING count(*) >= $2 ORDER BY faltas DESC, ultima DESC LIMIT 200`, [pol.days, pol.no_shows]) : { rows: [] };
  const { rows: lib } = await db.query(
    `SELECT r.*, p.name, p.medical_record FROM no_show_releases r JOIN patients p ON p.id = r.patient_id
      WHERE r.released_at > now() - interval '90 days' ORDER BY r.released_at DESC LIMIT 50`);
  return {
    politica: view(pol), anteriores: hist.map(view),
    bloqueados: bloq.map((r: any) => ({ paciente: { id: r.patient_id as string, nome: r.name as string, prontuario: r.medical_record as string },
      faltas: r.faltas as number, ultima_falta: r.ultima as Date })),
    liberacoes: lib.map((r: any) => ({ id: r.id as string, paciente: { nome: r.name as string, prontuario: r.medical_record as string },
      faltas: r.no_shows as number, motivo: r.reason as string, em: r.released_at as Date, por: r.released_by as string })),
    contagem: { bloqueados: bloq.length, liberacoes_90_dias: lib.length },
  };
}

export async function definir(db: Db, ctx: Ctx, b: z.infer<typeof politicaSchema>) {
  const ant = await ativa(db);
  if (ant) await db.query(`UPDATE no_show_policies SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [ant.id, ator(ctx)]);
  const { rows: [r] } = await db.query(
    `INSERT INTO no_show_policies (tenant_id, no_shows, days, created_by) VALUES ($1,$2,$3,$4) RETURNING *`, [ctx.tenantId, b.faltas, b.dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'no_show_policy', entityId: r.id, action: 'criacao',
    diff: { faltas: b.faltas, dias: b.dias, anterior: ant ? { faltas: ant.no_shows, dias: ant.days } : null } });
  return view(r);
}

export async function desativar(db: Db, ctx: Ctx) {
  const pol = await ativa(db);
  if (!pol) throw new AppError(409, 'SEM_POLITICA', 'Não há política de faltas ativa');
  const { rows: [r] } = await db.query(
    `UPDATE no_show_policies SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1 RETURNING *`, [pol.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'no_show_policy', entityId: pol.id, action: 'desativacao' });
  return view(r);
}

async function paciente(db: Db, prontuario: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = $1`, [prontuario]);
  if (!p) throw notFound('Paciente');
  return p;
}

export async function consultar(db: Db, q: z.infer<typeof pacienteSchema>) {
  const p = await paciente(db, q.prontuario);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, situacao: await situacao(db, p.id) };
}

export async function liberar(db: Db, ctx: Ctx, b: z.infer<typeof liberarSchema>) {
  const p = await paciente(db, b.prontuario);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('faltas:' || $1::text))`, [p.id]);
  const s = await situacao(db, p.id);
  if (!s) throw new AppError(409, 'SEM_POLITICA', 'Não há política de faltas ativa');
  if (!s.bloqueado) throw new AppError(409, 'NAO_BLOQUEADO', `O paciente tem ${s.faltas} falta(s) em ${s.dias} dias, abaixo do limite de ${s.limite}`);
  const { rows: [r] } = await db.query(
    `INSERT INTO no_show_releases (tenant_id, patient_id, no_shows, reason, released_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, p.id, s.faltas, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'no_show_release', entityId: r.id, action: 'liberacao', reason: b.motivo,
    diff: { prontuario: p.medical_record, faltas: s.faltas } });
  return { id: r.id as string, paciente: { nome: p.name as string, prontuario: p.medical_record as string }, situacao: await situacao(db, p.id) };
}
