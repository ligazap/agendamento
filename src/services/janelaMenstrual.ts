/**
 * Data da menstruação (ADR-266).
 *  - O admin define, por procedimento (histerossalpingografia, histeroscopia, biópsia de endométrio), a janela do
 *    ciclo em que ele pode ser feito (dia N a M, contado da data da última menstruação, DUM = dia 1); uma regra ativa
 *    por procedimento, só desativada.
 *  - A equipe registra a DUM da paciente (não futura, até 60 dias atrás); só inserção; vale a mais recente.
 *  - Na marcação do procedimento com regra (paciente que não seja do sexo masculino): sem DUM, ou com o exame a mais de
 *    60 dias da DUM → 422 DUM_NAO_INFORMADA; fora da janela → 409 FORA_DA_JANELA_MENSTRUAL, com as datas da janela.
 *    A busca não oferece os dias fora da janela (filtro único da busca). Aviso na marcação com o dia do ciclo.
 *  - Painel: os exames com regra nos próximos 30 dias, com o dia do ciclo e a situação.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DIAS = 60;

export const regraSchema = z.object({ procedimento_id: z.string().uuid(), dia_inicio: z.number().int().min(1).max(35), dia_fim: z.number().int().min(1).max(35) }).strict()
  .refine((b) => b.dia_fim >= b.dia_inicio, { message: 'dia_fim antes de dia_inicio', path: ['dia_fim'] });
export const dumSchema = z.object({ paciente_id: z.string().uuid(), data: z.string().regex(DATA) }).strict();

const DUM = (pac: string) => `(SELECT max(m.last_period) FROM patient_menstrual_dates m WHERE m.patient_id = ${pac})`;

/** Condição da busca (filtroBusca): c.start_at, $3 paciente, $4 fuso, $7 procedimento. */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM menstrual_window_rules w WHERE w.procedure_id = $7 AND w.active
   AND NOT EXISTS (SELECT 1 FROM patients_data pd WHERE pd.id = $3::uuid AND pd.sex = 'M')
   AND ${DUM('$3::uuid')} IS NOT NULL
   AND ((c.start_at AT TIME ZONE $4)::date - ${DUM('$3::uuid')} + 1 NOT BETWEEN w.day_from AND w.day_to)))`;

export async function regras(db: Db) {
  const { rows } = await db.query(
    `SELECT w.*, pr.code, pr.name FROM menstrual_window_rules w JOIN procedures pr ON pr.id = w.procedure_id ORDER BY w.active DESC, pr.name, w.created_at DESC LIMIT 100`);
  const { rows: ps } = await db.query(`SELECT id, code, name FROM procedures WHERE active AND appointment_type IN ('exame','cirurgia') ORDER BY name LIMIT 300`);
  return {
    itens: rows.map((w: any) => ({ id: w.id, ativa: w.active, procedimento: { id: w.procedure_id, codigo: w.code, nome: w.name }, dia_inicio: w.day_from, dia_fim: w.day_to,
      criada: { em: w.created_at, por: w.created_by } })),
    procedimentos: ps.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name })),
  };
}

export async function criarRegra(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM procedures WHERE id = $1`, [b.procedimento_id]);
  if (!p) throw notFound('Procedimento');
  const { rows: [dup] } = await db.query(`SELECT id FROM menstrual_window_rules WHERE procedure_id = $1 AND active`, [b.procedimento_id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'O procedimento já tem uma janela ativa: desative-a antes', { id: dup.id });
  const { rows: [w] } = await db.query(`INSERT INTO menstrual_window_rules (tenant_id, procedure_id, day_from, day_to, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.procedimento_id, b.dia_inicio, b.dia_fim, ator(ctx)]);
  await audit(db, ctx, { entity: 'menstrual_window_rule', entityId: w.id, action: 'criacao', diff: b });
  return { id: w.id as string, ...b, ativa: true };
}

export async function desativarRegra(db: Db, ctx: Ctx, id: string) {
  const { rows: [w] } = await db.query(`SELECT id, active FROM menstrual_window_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!w) throw notFound('Janela do ciclo');
  if (!w.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE menstrual_window_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'menstrual_window_rule', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function registrarDum(db: Db, ctx: Ctx, b: z.infer<typeof dumSchema>) {
  const { rows: [p] } = await db.query(`SELECT p.id, pd.sex FROM patients p LEFT JOIN patients_data pd ON pd.id = p.id WHERE p.id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  if (p.sex === 'M') throw new AppError(422, 'PACIENTE_SEXO_MASCULINO', 'O cadastro do paciente é do sexo masculino');
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const dias = (Date.parse(hoje) - Date.parse(b.data)) / 86400000;
  if (dias < 0 || dias > MAX_DIAS) throw new AppError(422, 'DUM_INVALIDA', `A DUM não pode ser futura nem de mais de ${MAX_DIAS} dias atrás`);
  const { rows: [m] } = await db.query(`INSERT INTO patient_menstrual_dates (tenant_id, patient_id, last_period, recorded_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.data, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_menstrual_date', entityId: m.id, action: 'registro', diff: b });
  return { id: m.id as string, ...b };
}

const somaDias = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

/** Na marcação (antes do INSERT). Devolve o dia do ciclo, quando a regra vale. */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; start: Date }) {
  const { rows: [r] } = await db.query(
    `SELECT w.day_from, w.day_to, ${DUM('$2::uuid')}::text AS dum, ($3::timestamptz AT TIME ZONE $4)::date - ${DUM('$2::uuid')} + 1 AS dia
       FROM menstrual_window_rules w WHERE w.procedure_id = $1 AND w.active
        AND NOT EXISTS (SELECT 1 FROM patients_data pd WHERE pd.id = $2::uuid AND pd.sex = 'M')`,
    [a.procedureId, a.patientId, a.start, ctx.timezone]);
  if (!r) return;
  if (!r.dum || r.dia > MAX_DIAS) throw new AppError(422, 'DUM_NAO_INFORMADA', `Este procedimento depende do ciclo (dia ${r.day_from} ao ${r.day_to}): registre a data da última menstruação`,
    { dia_inicio: r.day_from, dia_fim: r.day_to, dum: r.dum });
  if (r.dia < r.day_from || r.dia > r.day_to) throw new AppError(409, 'FORA_DA_JANELA_MENSTRUAL',
    `Fora da janela do ciclo: o exame seria no ${r.dia}º dia; marque entre ${somaDias(r.dum, r.day_from - 1)} e ${somaDias(r.dum, r.day_to - 1)}`,
    { dia_do_ciclo: r.dia, dum: r.dum, janela: { de: somaDias(r.dum, r.day_from - 1), ate: somaDias(r.dum, r.day_to - 1) } });
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; start: Date }) {
  const { rows: [r] } = await db.query(
    `SELECT w.day_from, w.day_to, ($3::timestamptz AT TIME ZONE $4)::date - ${DUM('$2::uuid')} + 1 AS dia
       FROM menstrual_window_rules w WHERE w.procedure_id = $1 AND w.active AND ${DUM('$2::uuid')} IS NOT NULL`,
    [a.procedureId, a.patientId, a.start, ctx.timezone]);
  if (!r) return null;
  return `Janela do ciclo: o exame cai no ${r.dia}º dia (janela do ${r.day_from}º ao ${r.day_to}º); se a menstruação atrasar ou adiantar, remarque.`;
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, pr.name AS exame, p.name, p.medical_record, w.day_from, w.day_to,
            ${DUM('a.patient_id')}::text AS dum, (a.start_at AT TIME ZONE $1)::date - ${DUM('a.patient_id')} + 1 AS dia
       FROM appointments a JOIN menstrual_window_rules w ON w.procedure_id = a.procedure_id AND w.active
       JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE a.status IN ('agendado','confirmado') AND a.start_at >= now() - interval '1 day' AND a.start_at < now() + interval '30 days'
      ORDER BY a.start_at LIMIT 300`, [ctx.timezone]);
  const itens = rows.map((r: any) => {
    const situacao = !r.dum || r.dia > MAX_DIAS ? 'sem_dum' : r.dia < r.day_from || r.dia > r.day_to ? 'fora_da_janela' : 'na_janela';
    return { id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame, paciente: { nome: r.name, prontuario: r.medical_record },
      dum: r.dum, dia_do_ciclo: r.dum ? r.dia : null, janela: { dia_inicio: r.day_from, dia_fim: r.day_to }, situacao };
  });
  return { resumo: { exames: itens.length, fora_da_janela: itens.filter((i) => i.situacao === 'fora_da_janela').length, sem_dum: itens.filter((i) => i.situacao === 'sem_dum').length }, itens };
}
