/**
 * Trabalhadora gestante exposta à radiação (ADR-303).
 *  - A declaração de gravidez (admin) registra a trabalhadora, a função, o código do dosímetro abdominal, a data da
 *    declaração (não futura) e a data provável do parto (até 300 dias depois). Uma ativa por trabalhadora; encerrada
 *    (desativada) no fim da gestação.
 *  - A leitura mensal do dosímetro abdominal (equipe): o mês (do mês da declaração até o atual) e a dose (mSv). Uma por
 *    mês; só inserção. Gestação encerrada não recebe leitura.
 *  - Limite: 1 mSv ao feto do restante da gestação (CNEN). A soma a partir de 0,5 mSv é investigação; acima de 1 mSv,
 *    excedido (a resposta traz o alerta).
 *  - Painel: gestações ativas com a soma, o percentual do limite, os meses sem leitura e as semanas até o parto.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const LIMITE_MSV = 1;
export const INVESTIGACAO_MSV = 0.5;
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const declaracaoSchema = z.object({ nome: z.string().trim().min(3).max(120), funcao: z.string().trim().min(2).max(60), dosimetro: z.string().trim().min(2).max(40),
  declarada_em: data, parto_previsto: data }).strict();
export const leituraSchema = z.object({ mes: z.string().regex(/^\d{4}-\d{2}$/), dose_msv: z.number().min(0).max(50) }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const situacao = (s: number) => s > LIMITE_MSV ? 'excedido' : s >= INVESTIGACAO_MSV ? 'investigacao' : 'dentro';

export async function declarar(db: Db, ctx: Ctx, b: z.infer<typeof declaracaoSchema>) {
  if (b.declarada_em > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A declaração não pode ser futura');
  const dias = (new Date(`${b.parto_previsto}T12:00:00Z`).getTime() - new Date(`${b.declarada_em}T12:00:00Z`).getTime()) / 86400000;
  if (dias <= 0 || dias > 300) throw new AppError(400, 'VALIDACAO', 'O parto previsto deve ser depois da declaração e em até 300 dias');
  const { rows: [dup] } = await db.query(`SELECT id FROM pregnant_workers WHERE active AND lower(btrim(worker_name)) = lower(btrim($1))`, [b.nome]);
  if (dup) throw new AppError(409, 'GESTACAO_ATIVA', 'Já existe uma gestação ativa desta trabalhadora', { id: dup.id });
  const { rows: [g] } = await db.query(
    `INSERT INTO pregnant_workers (tenant_id, worker_name, job_role, dosimeter_code, declared_on, due_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.nome, b.funcao, b.dosimetro, b.declarada_em, b.parto_previsto, ator(ctx)]);
  await audit(db, ctx, { entity: 'pregnant_worker', entityId: g.id, action: 'declaracao', diff: { funcao: b.funcao, dosimetro: b.dosimetro, declarada_em: b.declarada_em, parto_previsto: b.parto_previsto } });
  return { id: g.id as string, ...b, ativa: true };
}

export async function encerrar(db: Db, ctx: Ctx, id: string) {
  const { rows: [g] } = await db.query(`SELECT id, active FROM pregnant_workers WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw notFound('Gestação');
  if (!g.active) return { id, ativa: false, ja_encerrada: true };
  await db.query(`UPDATE pregnant_workers SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'pregnant_worker', entityId: id, action: 'encerramento' });
  return { id, ativa: false };
}

export async function registrarLeitura(db: Db, ctx: Ctx, id: string, b: z.infer<typeof leituraSchema>) {
  const { rows: [g] } = await db.query(`SELECT id, active, to_char(declared_on, 'YYYY-MM') AS mes_decl FROM pregnant_workers WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw notFound('Gestação');
  if (!g.active) throw new AppError(422, 'GESTACAO_ENCERRADA', 'Gestação encerrada');
  if (b.mes < g.mes_decl || b.mes > hoje(ctx).slice(0, 7)) throw new AppError(422, 'MES_INVALIDO', `O mês deve estar entre ${g.mes_decl} e o mês atual`);
  const { rows: [dup] } = await db.query(`SELECT id FROM pregnant_worker_doses WHERE worker_id = $1 AND month = $2::date`, [id, `${b.mes}-01`]);
  if (dup) throw new AppError(409, 'LEITURA_EXISTENTE', 'Este mês já tem a leitura', { id: dup.id });
  const { rows: [l] } = await db.query(`INSERT INTO pregnant_worker_doses (tenant_id, worker_id, month, dose_msv, recorded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, id, `${b.mes}-01`, b.dose_msv, ator(ctx)]);
  const { rows: [s] } = await db.query(`SELECT coalesce(sum(dose_msv), 0)::float AS soma FROM pregnant_worker_doses WHERE worker_id = $1`, [id]);
  const sit = situacao(s.soma);
  await audit(db, ctx, { entity: 'pregnant_worker_dose', entityId: l.id, action: 'registro', diff: { gestacao: id, ...b, soma: s.soma, situacao: sit } });
  return { id: l.id as string, gestacao_id: id, ...b, soma_msv: Math.round(s.soma * 1000) / 1000, situacao: sit,
    alerta: sit === 'excedido' ? `Dose ao feto acima de ${LIMITE_MSV} mSv: afastar da área controlada` : sit === 'investigacao' ? `Dose a partir de ${INVESTIGACAO_MSV} mSv: investigar` : null };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT g.*, g.declared_on::text AS decl, g.due_date::text AS parto, to_char(g.declared_on, 'YYYY-MM') AS mes_decl,
            coalesce((SELECT sum(d.dose_msv) FROM pregnant_worker_doses d WHERE d.worker_id = g.id), 0)::float AS soma,
            coalesce((SELECT array_agg(to_char(d.month, 'YYYY-MM') ORDER BY d.month) FROM pregnant_worker_doses d WHERE d.worker_id = g.id), '{}') AS meses,
            g.due_date - (now() AT TIME ZONE $1)::date AS dias_parto
       FROM pregnant_workers g WHERE g.active ORDER BY g.due_date LIMIT 200`, [ctx.timezone]);
  const atual = hoje(ctx).slice(0, 7);
  const itens = rows.map((r: any) => {
    const faltam: string[] = [];
    for (let [y, m] = r.mes_decl.split('-').map(Number); `${y}-${String(m).padStart(2, '0')}` < atual; m === 12 ? (y++, m = 1) : m++) {
      const k = `${y}-${String(m).padStart(2, '0')}`;
      if (!r.meses.includes(k)) faltam.push(k);
    }
    return { id: r.id, nome: r.worker_name, funcao: r.job_role, dosimetro: r.dosimeter_code, declarada_em: r.decl, parto_previsto: r.parto,
      semanas_ate_parto: Math.max(0, Math.round(Number(r.dias_parto) / 7)), soma_msv: Math.round(r.soma * 1000) / 1000,
      percentual_limite: Math.round((r.soma / LIMITE_MSV) * 1000) / 10, situacao: situacao(r.soma), meses_lidos: r.meses, meses_sem_leitura: faltam };
  });
  return { limite_msv: LIMITE_MSV, investigacao_msv: INVESTIGACAO_MSV,
    resumo: { gestacoes: itens.length, investigacao: itens.filter((i) => i.situacao === 'investigacao').length, excedido: itens.filter((i) => i.situacao === 'excedido').length }, itens };
}
