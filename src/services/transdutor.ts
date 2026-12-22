/**
 * Desinfecção do transdutor endocavitário (ADR-292).
 *  - Cadastro (admin): transdutores com o número de série (único entre os ativos) e o tipo (endocavitário ou de
 *    superfície); só desativados. O admin marca os procedimentos que usam o transdutor endocavitário.
 *  - A equipe registra a desinfecção de alto nível (método e lote da solução). Só inserção.
 *  - Uso no exame: um transdutor por exame; consome a última desinfecção, que vale para um único exame. Sem desinfecção
 *    depois do último uso → 422 TRANSDUTOR_NAO_DESINFETADO. Rastreio: cada exame aponta a desinfecção que o precedeu.
 *  - Check-in do exame de procedimento marcado sem o transdutor registrado → 422 TRANSDUTOR_PENDENTE.
 *  - Painel: transdutores (pronto ou aguardando desinfecção), usos e desinfecções do dia e o rastreio por transdutor.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const METODOS: Record<string, string> = { peroxido_hidrogenio: 'Peróxido de hidrogênio', ortoftalaldeido: 'Ortoftalaldeído (OPA)', ultravioleta: 'Ultravioleta C', acido_peracetico: 'Ácido peracético' };

export const transdutorSchema = z.object({ nome: z.string().trim().min(3).max(80), serie: z.string().trim().min(2).max(40), tipo: z.enum(['endocavitario', 'superficie']) }).strict();
export const procSchema = z.object({ procedimento_id: z.string().uuid() }).strict();
export const desinfeccaoSchema = z.object({ metodo: z.enum(['peroxido_hidrogenio', 'ortoftalaldeido', 'ultravioleta', 'acido_peracetico']), lote_solucao: z.string().trim().min(2).max(40).optional() }).strict();
export const usoSchema = z.object({ transdutor_id: z.string().uuid() }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

export async function criarTransdutor(db: Db, ctx: Ctx, b: z.infer<typeof transdutorSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM ultrasound_probes WHERE active AND upper(btrim(serial)) = upper(btrim($1))`, [b.serie]);
  if (dup) throw new AppError(409, 'SERIE_EXISTENTE', 'Já existe um transdutor ativo com este número de série', { id: dup.id });
  const { rows: [t] } = await db.query(`INSERT INTO ultrasound_probes (tenant_id, name, serial, kind, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [ctx.tenantId, b.nome, b.serie, b.tipo, ator(ctx)]);
  await audit(db, ctx, { entity: 'ultrasound_probe', entityId: t.id, action: 'criacao', diff: b });
  return { id: t.id as string, ...b, ativo: true };
}

async function desativar(db: Db, ctx: Ctx, tabela: 'ultrasound_probes' | 'endocavitary_procedures', entidade: string, nome: string, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM ${tabela} WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound(nome);
  if (!r.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE ${tabela} SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: entidade, entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}
export const desativarTransdutor = (db: Db, ctx: Ctx, id: string) => desativar(db, ctx, 'ultrasound_probes', 'ultrasound_probe', 'Transdutor', id);
export const desativarProcedimento = (db: Db, ctx: Ctx, id: string) => desativar(db, ctx, 'endocavitary_procedures', 'endocavitary_procedure', 'Procedimento endocavitário', id);

export async function marcarProcedimento(db: Db, ctx: Ctx, b: z.infer<typeof procSchema>) {
  const { rows: [p] } = await db.query(`SELECT name FROM procedures WHERE id = $1`, [b.procedimento_id]);
  if (!p) throw notFound('Procedimento');
  const { rows: [dup] } = await db.query(`SELECT id FROM endocavitary_procedures WHERE active AND procedure_id = $1`, [b.procedimento_id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Este procedimento já usa o transdutor endocavitário', { id: dup.id });
  const { rows: [r] } = await db.query(`INSERT INTO endocavitary_procedures (tenant_id, procedure_id, created_by) VALUES ($1,$2,$3) RETURNING id`, [ctx.tenantId, b.procedimento_id, ator(ctx)]);
  await audit(db, ctx, { entity: 'endocavitary_procedure', entityId: r.id, action: 'criacao', diff: b });
  return { id: r.id as string, ...b, procedimento: p.name, ativo: true };
}

/** Desinfecção ainda não usada (a mais recente, posterior ao último uso). */
async function pronta(db: Db, probeId: string) {
  const { rows: [d] } = await db.query(
    `SELECT d.id, d.recorded_at FROM probe_disinfections d WHERE d.probe_id = $1
        AND d.recorded_at > coalesce((SELECT max(u.recorded_at) FROM exam_probe_uses u WHERE u.probe_id = $1), '-infinity')
        AND NOT EXISTS (SELECT 1 FROM exam_probe_uses u WHERE u.disinfection_id = d.id)
      ORDER BY d.recorded_at DESC LIMIT 1`, [probeId]);
  return d as { id: string; recorded_at: string } | undefined;
}

export async function desinfetar(db: Db, ctx: Ctx, probeId: string, b: z.infer<typeof desinfeccaoSchema>) {
  const { rows: [t] } = await db.query(`SELECT id, active FROM ultrasound_probes WHERE id = $1 FOR UPDATE`, [probeId]);
  if (!t) throw notFound('Transdutor');
  if (!t.active) throw new AppError(422, 'TRANSDUTOR_INATIVO', 'Transdutor desativado');
  const { rows: [d] } = await db.query(`INSERT INTO probe_disinfections (tenant_id, probe_id, method, solution_lot, recorded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, probeId, b.metodo, b.lote_solucao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'probe_disinfection', entityId: d.id, action: 'registro', diff: { transdutor: probeId, ...b } });
  return { id: d.id as string, transdutor_id: probeId, ...b };
}

export async function usarNoExame(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof usoSchema>) {
  const { rows: [a] } = await db.query(`SELECT status::text AS status FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (!['agendado', 'confirmado', 'em_atendimento'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INVALIDO', `Agendamento ${a.status}`);
  const { rows: [dup] } = await db.query(`SELECT id FROM exam_probe_uses WHERE appointment_id = $1`, [appointmentId]);
  if (dup) throw new AppError(409, 'TRANSDUTOR_JA_REGISTRADO', 'O exame já tem o transdutor registrado', { id: dup.id });
  const { rows: [t] } = await db.query(`SELECT name, kind, active FROM ultrasound_probes WHERE id = $1 FOR UPDATE`, [b.transdutor_id]);
  if (!t) throw notFound('Transdutor');
  if (!t.active) throw new AppError(422, 'TRANSDUTOR_INATIVO', 'Transdutor desativado');
  if (t.kind !== 'endocavitario') throw new AppError(422, 'NAO_E_ENDOCAVITARIO', 'Registre um transdutor endocavitário');
  const d = await pronta(db, b.transdutor_id);
  if (!d) throw new AppError(422, 'TRANSDUTOR_NAO_DESINFETADO', `${t.name}: sem desinfecção de alto nível depois do último uso`);
  const { rows: [u] } = await db.query(
    `INSERT INTO exam_probe_uses (tenant_id, appointment_id, probe_id, disinfection_id, recorded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, appointmentId, b.transdutor_id, d.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_probe_use', entityId: u.id, action: 'registro', diff: { agendamento: appointmentId, transdutor: b.transdutor_id, desinfeccao: d.id } });
  return { id: u.id as string, agendamento_id: appointmentId, transdutor_id: b.transdutor_id, transdutor: t.name, desinfeccao_id: d.id, desinfetado_em: d.recorded_at };
}

export async function aoMarcar(db: Db, o: { procedureId: string }) {
  const { rows: [r] } = await db.query(`SELECT 1 FROM endocavitary_procedures WHERE active AND procedure_id = $1`, [o.procedureId]);
  return r ? 'Transdutor endocavitário: registre o transdutor desinfetado (alto nível) antes do check-in.' : null;
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM exam_probe_uses u WHERE u.appointment_id = a.id) AS tem
       FROM appointments a JOIN endocavitary_procedures e ON e.active AND e.procedure_id = a.procedure_id WHERE a.id = $1`, [appointmentId]);
  if (r && !r.tem) throw new AppError(422, 'TRANSDUTOR_PENDENTE', 'Registre o transdutor endocavitário desinfetado antes do check-in');
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows: ts } = await db.query(`SELECT id, name, serial, kind, active FROM ultrasound_probes ORDER BY active DESC, name LIMIT 200`);
  const itens = [];
  for (const t of ts) {
    const d = t.active ? await pronta(db, t.id) : undefined;
    const { rows: usos } = await db.query(
      `SELECT u.recorded_at, u.appointment_id, p.name, p.medical_record, d.method, d.recorded_at AS desinfetado_em
         FROM exam_probe_uses u JOIN appointments a ON a.id = u.appointment_id JOIN patients p ON p.id = a.patient_id JOIN probe_disinfections d ON d.id = u.disinfection_id
        WHERE u.probe_id = $1 AND (u.recorded_at AT TIME ZONE $2)::date = $3::date ORDER BY u.recorded_at DESC LIMIT 50`, [t.id, ctx.timezone, dia]);
    const { rows: [n] } = await db.query(`SELECT count(*)::int AS n FROM probe_disinfections WHERE probe_id = $1 AND (recorded_at AT TIME ZONE $2)::date = $3::date`, [t.id, ctx.timezone, dia]);
    itens.push({ id: t.id, nome: t.name, serie: t.serial, tipo: t.kind, ativo: t.active,
      situacao: !t.active ? 'inativo' : t.kind !== 'endocavitario' ? 'superficie' : d ? 'pronto' : 'aguardando_desinfeccao',
      desinfeccoes_no_dia: n.n, usos: usos.map((u: any) => ({ em: u.recorded_at, agendamento_id: u.appointment_id, paciente: { nome: u.name, prontuario: u.medical_record },
        metodo: u.method, metodo_nome: METODOS[u.method], desinfetado_em: u.desinfetado_em })) });
  }
  const { rows: procs } = await db.query(`SELECT e.id, pr.id AS pid, pr.code, pr.name FROM endocavitary_procedures e JOIN procedures pr ON pr.id = e.procedure_id WHERE e.active ORDER BY pr.name`);
  const { rows: ps } = await db.query(`SELECT id, code, name FROM procedures WHERE active AND appointment_type = 'exame' ORDER BY name LIMIT 300`);
  return { dia, resumo: { transdutores: itens.filter((i) => i.ativo).length, aguardando: itens.filter((i) => i.situacao === 'aguardando_desinfeccao').length,
    usos: itens.reduce((s, i) => s + i.usos.length, 0) }, itens,
    procedimentos_marcados: procs.map((p: any) => ({ id: p.id, procedimento: { id: p.pid, codigo: p.code, nome: p.name } })),
    procedimentos: ps.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name })) };
}
