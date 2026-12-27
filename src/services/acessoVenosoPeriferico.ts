/**
 * Acesso venoso periférico à beira do leito (ADR-667).
 *  - Punção: sítio, calibre (gauge), tentativas; a troca programada vence em 96 h por padrão.
 *  - Avaliação por turno pela escala VIP (flebite, grau 0 a 4) com os sinais observados; grau ≥ 2 pede troca.
 *  - Retirada com motivo (programada, flebite, infiltração, obstrução, tração, suspeita de infecção, fim do tratamento, outro).
 *  Diferente de "acesso venoso difícil" (ADR-205), que é a avaliação prévia de dificuldade de punção.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const SITIOS = {
  mao_dir: 'Dorso da mão D', mao_esq: 'Dorso da mão E', antebraco_dir: 'Antebraço D', antebraco_esq: 'Antebraço E',
  fossa_dir: 'Fossa cubital D', fossa_esq: 'Fossa cubital E', braco_dir: 'Braço D', braco_esq: 'Braço E',
  jugular_ext: 'Jugular externa', pe: 'Pé', outro: 'Outro',
} as const;
export const CALIBRES = ['14', '16', '18', '20', '22', '24'] as const;
export const SINAIS_VIP = {
  dor: 'Dor', eritema: 'Eritema', edema: 'Edema', endurecimento: 'Endurecimento',
  cordao: 'Cordão venoso palpável', secrecao: 'Secreção/pus', febre: 'Febre',
} as const;
export const MOTIVOS_RETIRADA = {
  programada: 'Troca programada', flebite: 'Flebite', infiltracao: 'Infiltração', obstrucao: 'Obstrução',
  tracao: 'Tração/saída acidental', suspeita_infeccao: 'Suspeita de infecção', fim_tratamento: 'Fim do tratamento', outro: 'Outro',
} as const;

export const puncaoSchema = z.object({
  atendimento: z.string().trim().min(3).max(40).optional(),
  prontuario: z.string().trim().min(1).max(40).optional(),
  sitio: z.enum(Object.keys(SITIOS) as [keyof typeof SITIOS, ...(keyof typeof SITIOS)[]]),
  calibre: z.enum(CALIBRES as unknown as [string, ...string[]]),
  tentativas: z.number().int().min(1).max(10).default(1),
  horas_troca: z.number().int().min(24).max(168).default(96),
}).refine((b) => !!b.atendimento !== !!b.prontuario, { message: 'Informe o atendimento ou o prontuário (um dos dois)' });
export const avaliacaoSchema = z.object({
  flebite_grau: z.number().int().min(0).max(4),
  sinais: z.array(z.enum(Object.keys(SINAIS_VIP) as [keyof typeof SINAIS_VIP, ...(keyof typeof SINAIS_VIP)[]])).default([]),
  observacao: z.string().trim().min(1).max(300).optional(),
}).strict();
export const retiradaSchema = z.object({
  motivo: z.enum(Object.keys(MOTIVOS_RETIRADA) as [keyof typeof MOTIVOS_RETIRADA, ...(keyof typeof MOTIVOS_RETIRADA)[]]),
  observacao: z.string().trim().min(1).max(300).optional(),
}).refine((b) => b.motivo !== 'outro' || !!b.observacao, { message: 'motivo "outro": descreva em observação' });
export const painelSchema = z.object({ situacao: z.enum(['abertos', 'vencidos', 'todos']).default('abertos') });

async function resolverPaciente(db: Db, b: { atendimento?: string; prontuario?: string }) {
  if (b.atendimento) {
    const { rows: [a] } = await db.query(`SELECT id, patient_id FROM appointments WHERE protocol = upper($1)`, [b.atendimento]);
    if (!a) throw new AppError(404, 'ATENDIMENTO_NAO_ENCONTRADO', `Atendimento ${b.atendimento} não encontrado`);
    return { patientId: a.patient_id as string, apptId: a.id as string };
  }
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = $1`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  return { patientId: p.id as string, apptId: null as string | null };
}

const ACESSO_SQL = `SELECT v.*, p.name AS paciente, p.medical_record AS prontuario, a.protocol AS atendimento,
    (SELECT to_jsonb(x) FROM (SELECT s.phlebitis_grade, s.signs, s.note, s.assessed_by, s.assessed_at
       FROM vascular_access_assessments s WHERE s.access_id = v.id ORDER BY s.assessed_at DESC LIMIT 1) x) AS ultima
  FROM vascular_accesses v JOIN patients p ON p.id = v.patient_id LEFT JOIN appointments a ON a.id = v.appointment_id`;

const view = (v: any) => {
  const aberto = !v.removed_at;
  const vencido = aberto && new Date(v.due_at) < new Date();
  const u = v.ultima as any;
  return {
    id: v.id as string, paciente: { id: v.patient_id as string, nome: v.paciente as string, prontuario: v.prontuario as string },
    atendimento: v.atendimento as string | null,
    sitio: v.site as string, sitio_nome: SITIOS[v.site as keyof typeof SITIOS], calibre: v.gauge as string, tentativas: v.attempts as number,
    puncao: { por: v.inserted_by as string, em: v.inserted_at as Date }, vence_em: v.due_at as Date,
    situacao: v.removed_at ? 'retirado' : vencido ? 'vencido' : 'ativo',
    ultima_avaliacao: u ? { flebite_grau: u.phlebitis_grade as number, sinais: (u.signs ?? []) as string[], observacao: u.note as string | null, por: u.assessed_by as string, em: u.assessed_at as string } : null,
    retirada: v.removed_at ? { em: v.removed_at as Date, por: v.removed_by as string, motivo: v.removal_reason as string, motivo_nome: MOTIVOS_RETIRADA[v.removal_reason as keyof typeof MOTIVOS_RETIRADA], observacao: v.removal_note as string | null } : null,
  };
};

export async function ver(db: Db, id: string) {
  const { rows: [v] } = await db.query(`${ACESSO_SQL} WHERE v.id = $1`, [id]);
  if (!v) throw notFound('Acesso venoso');
  const { rows: aval } = await db.query(
    `SELECT phlebitis_grade, signs, note, assessed_by, assessed_at FROM vascular_access_assessments WHERE access_id = $1 ORDER BY assessed_at DESC`, [id]);
  return { ...view(v), avaliacoes: aval.map((a: any) => ({ flebite_grau: a.phlebitis_grade as number, sinais: (a.signs ?? []) as string[], observacao: a.note as string | null, por: a.assessed_by as string, em: a.assessed_at as Date })) };
}

export async function puncionar(db: Db, ctx: Ctx, b: z.infer<typeof puncaoSchema>) {
  const { patientId, apptId } = await resolverPaciente(db, b);
  const { rows: [v] } = await db.query(
    `INSERT INTO vascular_accesses (tenant_id, patient_id, appointment_id, site, gauge, attempts, inserted_by, due_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now() + make_interval(hours => $8)) RETURNING id`,
    [ctx.tenantId, patientId, apptId, b.sitio, b.calibre, b.tentativas, ator(ctx), b.horas_troca]);
  await audit(db, ctx, { entity: 'vascular_access', entityId: v.id, action: 'puncao', diff: { sitio: b.sitio, calibre: b.calibre, tentativas: b.tentativas } });
  return ver(db, v.id);
}

export async function avaliar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof avaliacaoSchema>) {
  const { rows: [v] } = await db.query(`SELECT removed_at FROM vascular_accesses WHERE id = $1 FOR UPDATE`, [id]);
  if (!v) throw notFound('Acesso venoso');
  if (v.removed_at) throw new AppError(409, 'ACESSO_RETIRADO', 'Este acesso já foi retirado');
  await db.query(
    `INSERT INTO vascular_access_assessments (tenant_id, access_id, phlebitis_grade, signs, note, assessed_by) VALUES ($1,$2,$3,$4,$5,$6)`,
    [ctx.tenantId, id, b.flebite_grau, b.sinais, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'vascular_access', entityId: id, action: 'avaliacao', diff: { flebite_grau: b.flebite_grau, sinais: b.sinais } });
  return ver(db, id);
}

export async function retirar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof retiradaSchema>) {
  const { rows: [v] } = await db.query(`SELECT removed_at FROM vascular_accesses WHERE id = $1 FOR UPDATE`, [id]);
  if (!v) throw notFound('Acesso venoso');
  if (v.removed_at) throw new AppError(409, 'ACESSO_RETIRADO', 'Este acesso já foi retirado');
  await db.query(`UPDATE vascular_accesses SET removed_at = now(), removed_by = $2, removal_reason = $3, removal_note = $4 WHERE id = $1`,
    [id, ator(ctx), b.motivo, b.observacao ?? null]);
  await audit(db, ctx, { entity: 'vascular_access', entityId: id, action: 'retirada', reason: b.motivo });
  return ver(db, id);
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const filtro = q.situacao === 'abertos' ? `v.removed_at IS NULL`
    : q.situacao === 'vencidos' ? `v.removed_at IS NULL AND v.due_at < now()` : `v.inserted_at > now() - interval '30 days'`;
  const { rows } = await db.query(`${ACESSO_SQL} WHERE ${filtro} ORDER BY v.removed_at IS NOT NULL, v.due_at LIMIT 300`);
  const { rows: [m] } = await db.query(
    `SELECT count(*) FILTER (WHERE removed_at IS NULL)::int AS abertos,
            count(*) FILTER (WHERE removed_at IS NULL AND due_at < now())::int AS vencidos FROM vascular_accesses`);
  return { situacao: q.situacao, resumo: { abertos: m.abertos, vencidos: m.vencidos }, acessos: rows.map(view) };
}
