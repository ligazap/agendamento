/**
 * Responsável pelo paciente (ADR-166).
 *  - Menor, curatelado ou paciente que depende de outra pessoa: nome, parentesco, se é o responsável legal, telefone
 *    (cifrado, com hash de busca, como o do paciente: ADR-058) e se recebe as mensagens. Só é revogado, com motivo.
 *  - Bot: o telefone do responsável encontra os pacientes de quem ele cuida. Encontrado assim, o bot pede o CPF do
 *    paciente (o telefone sozinho não basta), e aceita o telefone do responsável nas ações sobre os agendamentos dele.
 *  - Os eventos do agendamento para o LigaZap levam o responsável que recebe mensagens.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { normalizePhone } from '../lib/format.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const PARENTESCO = { mae: 'Mãe', pai: 'Pai', tutor: 'Tutor(a)', curador: 'Curador(a)', conjuge: 'Cônjuge', filho: 'Filho(a)', irmao: 'Irmão(ã)', outro: 'Outro' } as const;
export const criarSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  nome: z.string().trim().min(3).max(120),
  parentesco: z.enum(['mae', 'pai', 'tutor', 'curador', 'conjuge', 'filho', 'irmao', 'outro']),
  telefone: z.string().trim().refine((t) => { const d = t.replace(/\D/g, ''); return d.length >= 10 && d.length <= 13; }, 'Telefone inválido'),
  responsavel_legal: z.boolean().default(false),
  recebe_mensagens: z.boolean().default(true),
}).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });
export const revogarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

const mascara = (t: string | null) => (t ? `${t.slice(0, -4).replace(/\d(?=\d{4})/g, '•')}${t.slice(-4)}` : null);
const view = (r: any) => ({ id: r.id as string, nome: r.name as string, parentesco: r.relationship as string,
  parentesco_nome: PARENTESCO[r.relationship as keyof typeof PARENTESCO], responsavel_legal: r.legal_guardian as boolean,
  recebe_mensagens: r.receives_messages as boolean, telefone: r.telefone as string, ativo: r.active as boolean,
  criado: { em: r.created_at as Date, por: r.created_by as string },
  revogado: r.revoked_at ? { em: r.revoked_at as Date, por: r.revoked_by as string, motivo: r.revoke_reason as string } : null });
const SQL = `SELECT g.*, private.pii_dec(g.phone_enc) AS telefone FROM patient_guardians g`;

async function paciente(db: Db, prontuario: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record, birth_date, phone_whatsapp FROM patients WHERE medical_record = $1`, [prontuario]);
  if (!p) throw notFound('Paciente');
  return p;
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const p = await paciente(db, q.prontuario);
  const { rows } = await db.query(`${SQL} WHERE g.patient_id = $1 ORDER BY g.active DESC, g.created_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string, nascimento: p.birth_date as string | null,
    telefone: mascara(p.phone_whatsapp) }, responsaveis: rows.map(view) };
}

/** Os responsáveis ativos cadastrados recentemente, e os totais. */
export async function lista(db: Db) {
  const { rows } = await db.query(
    `${SQL.replace('FROM patient_guardians g', ', p.name AS paciente, p.medical_record FROM patient_guardians g JOIN patients p ON p.id = g.patient_id')}
      WHERE g.active ORDER BY g.created_at DESC LIMIT 200`);
  const { rows: [k] } = await db.query(
    `SELECT count(*) FILTER (WHERE active)::int AS ativos, count(DISTINCT patient_id) FILTER (WHERE active)::int AS pacientes,
            count(*) FILTER (WHERE active AND legal_guardian)::int AS legais FROM patient_guardians`);
  return { responsaveis: rows.map((r: any) => ({ ...view(r), paciente: { nome: r.paciente as string, prontuario: r.medical_record as string } })),
    contagem: { ativos: k.ativos, pacientes: k.pacientes, responsaveis_legais: k.legais } };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const p = await paciente(db, b.prontuario);
  const tel = normalizePhone(b.telefone);
  if (p.phone_whatsapp && p.phone_whatsapp === tel) throw new AppError(422, 'TELEFONE_DO_PACIENTE', 'Este já é o telefone do próprio paciente');
  const { rows: [r] } = await db.query(
    `INSERT INTO patient_guardians (tenant_id, patient_id, name, relationship, legal_guardian, receives_messages, phone_enc, phone_hash, created_by)
     VALUES ($1,$2,$3,$4,$5,$6, private.pii_enc($7), private.pii_hash($7), $8) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, p.id, b.nome, b.parentesco, b.responsavel_legal, b.recebe_mensagens, tel, ator(ctx)]);
  if (!r) throw new AppError(409, 'RESPONSAVEL_EXISTENTE', 'Já há um responsável ativo com este telefone para o paciente');
  await audit(db, ctx, { entity: 'patient_guardian', entityId: r.id, action: 'criacao',
    diff: { prontuario: p.medical_record, nome: b.nome, parentesco: b.parentesco, telefone: mascara(tel), responsavel_legal: b.responsavel_legal, recebe_mensagens: b.recebe_mensagens } });
  const { rows: [x] } = await db.query(`${SQL} WHERE g.id = $1`, [r.id]);
  return view(x);
}

export async function revogar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof revogarSchema>) {
  const { rows: [g] } = await db.query(`SELECT active FROM patient_guardians WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw notFound('Responsável');
  if (!g.active) throw new AppError(409, 'RESPONSAVEL_REVOGADO', 'O responsável já foi revogado');
  await db.query(`UPDATE patient_guardians SET active = false, revoked_at = now(), revoked_by = $2, revoke_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'patient_guardian', entityId: id, action: 'revogacao', reason: b.motivo });
  const { rows: [x] } = await db.query(`${SQL} WHERE g.id = $1`, [id]);
  return view(x);
}

/** O telefone é de um responsável ativo do paciente. */
export async function telefoneAutorizado(db: Db, patientId: string, telefone: string) {
  const { rows: [r] } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM patient_guardians WHERE patient_id = $1 AND active AND phone_hash = private.pii_hash($2)) AS ok`,
    [patientId, normalizePhone(telefone)]);
  return r.ok as boolean;
}

/** O responsável que recebe as mensagens (o legal primeiro), para os eventos do agendamento. */
export async function paraMensagens(db: Db, patientId: string) {
  const { rows: [r] } = await db.query(
    `SELECT name, relationship, private.pii_dec(phone_enc) AS telefone FROM patient_guardians
      WHERE patient_id = $1 AND active AND receives_messages ORDER BY legal_guardian DESC, created_at LIMIT 1`, [patientId]);
  return r ? { nome: r.name as string, parentesco: r.relationship as string, telefone: r.telefone as string } : null;
}
