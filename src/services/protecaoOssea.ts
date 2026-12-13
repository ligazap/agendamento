/**
 * Agente de proteção óssea: ácido zoledrônico, pamidronato e denosumabe (ADR-136).
 *  - Curso por paciente com a indicação e o intervalo. Antes de abrir: avaliação odontológica (ou a dispensa com motivo),
 *    pela osteonecrose de mandíbula (ONM).
 *  - Cada dose registra o cálcio corrigido, a creatinina e o clearance (Cockcroft-Gault), a dose, o cálcio e a vitamina D
 *    em uso e a pergunta sobre a mandíbula. O sistema calcula a dose:
 *      ácido zoledrônico 4 mg (> 60 mL/min), 3,5 (50 a 60), 3,3 (40 a 49), 3,0 (30 a 39), não aplicar < 30;
 *      pamidronato 90 mg, não aplicar < 30; denosumabe 120 mg (60 mg na perda óssea do tratamento), sem ajuste renal.
 *  - Bloqueia a dose: cálcio corrigido < 8,5 mg/dL; sintoma na mandíbula (suspender o curso); denosumabe sem cálcio e
 *    vitamina D (fora da hipercalcemia); dose antes do intervalo (tolerância de 7 dias).
 *  - O curso pode ser suspenso (com suspeita de ONM ou não) e retomado, com motivo, e encerrado.
 *  - Alertas: dose atrasada, suspeita de ONM, dispensa da avaliação odontológica, denosumabe com clearance < 30.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const somaDias = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const br = (d: string) => d.split('-').reverse().join('/');
const num = (v: number) => String(v).replace('.', ',');
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const AGENTES = { acido_zoledronico: 'Ácido zoledrônico', pamidronato: 'Pamidronato', denosumabe: 'Denosumabe' } as const;
export const INDICACOES = { metastase_ossea: 'Metástase óssea', mieloma: 'Mieloma', hipercalcemia: 'Hipercalcemia da malignidade', perda_ossea_tratamento: 'Perda óssea pelo tratamento' } as const;
export const MOTIVOS_FIM = { fim_tratamento: 'Fim do tratamento', osteonecrose: 'Osteonecrose de mandíbula', toxicidade: 'Toxicidade', obito: 'Óbito', transferencia: 'Transferência' } as const;

export const cursoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  agente: z.enum(Object.keys(AGENTES) as [keyof typeof AGENTES]),
  indicacao: z.enum(Object.keys(INDICACOES) as [keyof typeof INDICACOES]),
  intervalo_semanas: z.number().int().min(3).max(52),
  avaliacao_odontologica: data.optional(),
  dispensa_odontologica: z.string().trim().min(5).max(300).optional(),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const doseSchema = z.object({
  profissional_id: z.string().uuid(),
  data: data,
  calcio_corrigido: z.number().min(4).max(20),
  creatinina: z.number().min(0.1).max(20),
  peso: z.number().min(20).max(350),
  sexo: z.enum(['F', 'M']),
  idade: z.number().int().min(18).max(120).optional(),
  calcio_vitamina_d: z.boolean(),
  sintomas_mandibula: z.boolean(),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const suspenderSchema = z.object({ motivo: z.string().trim().min(5).max(300), suspeita_osteonecrose: z.boolean().default(false) }).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const encerrarSchema = z.object({ motivo: z.enum(Object.keys(MOTIVOS_FIM) as [keyof typeof MOTIVOS_FIM]) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

export const clearance = (idade: number, peso: number, cr: number, sexo: 'F' | 'M') =>
  Math.round((((140 - idade) * peso) / (72 * cr)) * (sexo === 'F' ? 0.85 : 1) * 10) / 10;
/** Dose pelo agente, a indicação e o clearance; null quando não se aplica. */
export function dosePara(agente: keyof typeof AGENTES, indicacao: keyof typeof INDICACOES, crcl: number): string | null {
  if (agente === 'denosumabe') return indicacao === 'perda_ossea_tratamento' ? '60 mg SC' : '120 mg SC';
  if (crcl < 30) return null;
  if (agente === 'pamidronato') return '90 mg IV em 2 h';
  return `${crcl > 60 ? '4' : crcl >= 50 ? '3,5' : crcl >= 40 ? '3,3' : '3'} mg IV em 15 min`;
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `ossea_${ano}`]);
  return `OSS-${ano}-${String(c.value).padStart(6, '0')}`;
}

const dView = (d: any) => ({
  id: d.id as string, data: d.given_on as string, profissional: d.profissional as string, calcio_corrigido: Number(d.corrected_calcium), creatinina: Number(d.creatinine),
  clearance: Number(d.crcl), dose: d.dose as string, calcio_vitamina_d: d.calcium_vitd as boolean, sintomas_mandibula: d.jaw_symptoms as boolean,
  observacao: d.notes as string | null, registrada: { em: d.recorded_at as Date, por: d.recorded_by as string },
  invalidacao: d.invalidated_at ? { em: d.invalidated_at as Date, por: d.invalidated_by as string, motivo: d.invalidate_reason as string } : null,
});
const cursoView = (c: any, ds: ReturnType<typeof dView>[], hoje: string) => {
  const validas = ds.filter((d) => !d.invalidacao), ultima = validas.at(-1) ?? null;
  const proxima = c.status === 'ativo' ? (ultima ? somaDias(ultima.data, c.interval_weeks * 7) : hoje) : null;
  const alertas: string[] = [];
  if (c.onj_suspected && c.status !== 'encerrado') alertas.push('Suspeita de osteonecrose de mandíbula: avaliação odontológica/bucomaxilo');
  if (c.status === 'suspenso') alertas.push(`Curso suspenso: ${c.suspend_reason}`);
  if (c.status === 'ativo') {
    if (ultima && proxima! < hoje) alertas.push(`Dose atrasada desde ${br(proxima!)}`);
    if (!c.dental_eval_on) alertas.push('Sem avaliação odontológica (dispensada)');
    if (c.agent === 'denosumabe' && ultima && ultima.clearance < 30) alertas.push(`Denosumabe com clearance ${num(ultima.clearance)} mL/min: risco de hipocalcemia grave`);
  }
  return {
    id: c.id as string, codigo: c.code as string, paciente: { id: c.patient_id as string, nome: c.paciente as string, prontuario: c.medical_record as string },
    agente: c.agent as string, agente_nome: AGENTES[c.agent as keyof typeof AGENTES], indicacao: c.indication as string, indicacao_nome: INDICACOES[c.indication as keyof typeof INDICACOES],
    intervalo_semanas: c.interval_weeks as number, avaliacao_odontologica: c.dental_eval_on as string | null, dispensa_odontologica: c.dental_waiver as string | null,
    observacao: c.notes as string | null, status: c.status as string, aberto: { em: c.opened_at as Date, por: c.opened_by as string },
    suspensao: c.suspended_at ? { em: c.suspended_at as Date, por: c.suspended_by as string, motivo: c.suspend_reason as string } : null, suspeita_osteonecrose: c.onj_suspected as boolean,
    encerramento: c.closed_at ? { em: c.closed_at as Date, por: c.closed_by as string, motivo: c.close_reason as string } : null,
    doses_aplicadas: validas.length, ultima_dose: ultima ? { data: ultima.data, dose: ultima.dose, calcio_corrigido: ultima.calcio_corrigido, clearance: ultima.clearance } : null,
    proxima_dose: proxima, alertas, doses: ds,
  };
};
async function carregar(db: Db, ctx: Ctx, where: string, params: unknown[]) {
  const { rows } = await db.query(
    `SELECT x.*, (SELECT coalesce(json_agg(d ORDER BY d.given_on, d.recorded_at), '[]') FROM (SELECT bd.*, pr.name AS profissional FROM bone_agent_doses bd
        JOIN professionals pr ON pr.id = bd.professional_id WHERE bd.course_id = x.id) d) AS ds
       FROM (SELECT c.*, p.name AS paciente, p.medical_record FROM bone_agent_courses c JOIN patients p ON p.id = c.patient_id
              WHERE ${where} ORDER BY c.opened_at DESC LIMIT 300) x ORDER BY x.opened_at DESC`, params);
  const hoje = hojeDe(ctx);
  return rows.map((c: any) => cursoView(c, (c.ds as any[]).map(dView), hoje));
}

export async function ver(db: Db, ctx: Ctx, id: string) {
  const [c] = await carregar(db, ctx, 'c.id = $1', [id]);
  if (!c) throw notFound('Curso de proteção óssea');
  return c;
}

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof cursoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (!b.avaliacao_odontologica && !b.dispensa_odontologica)
    throw new AppError(422, 'AVALIACAO_ODONTOLOGICA_OBRIGATORIA', 'Informe a data da avaliação odontológica ou o motivo de dispensá-la (risco de osteonecrose de mandíbula)');
  if (b.avaliacao_odontologica && b.avaliacao_odontologica > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A avaliação odontológica não pode ser futura');
  const { rows: [ja] } = await db.query(`SELECT code FROM bone_agent_courses WHERE patient_id = $1 AND status <> 'encerrado'`, [p.id]);
  if (ja) throw new AppError(409, 'CURSO_ATIVO', `Já há o curso ${ja.code} aberto`);
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO bone_agent_courses (tenant_id, code, patient_id, agent, indication, interval_weeks, dental_eval_on, dental_waiver, notes, opened_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.agente, b.indicacao, b.intervalo_semanas, b.avaliacao_odontologica ?? null, b.avaliacao_odontologica ? null : b.dispensa_odontologica, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'bone_agent_course', entityId: r.id, action: 'abertura', newStatus: 'ativo', diff: { codigo: cod, agente: b.agente, indicacao: b.indicacao } });
  return ver(db, ctx, r.id);
}

export async function aplicar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof doseSchema>) {
  const { rows: [c] } = await db.query(
    `SELECT c.status, c.patient_id, c.code, c.agent, c.indication, c.interval_weeks, p.birth_date,
            (SELECT max(given_on) FROM bone_agent_doses d WHERE d.course_id = c.id AND d.invalidated_at IS NULL) AS ultima
       FROM bone_agent_courses c JOIN patients p ON p.id = c.patient_id WHERE c.id = $1 FOR UPDATE OF c`, [id]);
  if (!c) throw notFound('Curso de proteção óssea');
  if (c.status === 'encerrado') throw new AppError(409, 'CURSO_ENCERRADO', 'O curso está encerrado');
  if (c.status === 'suspenso') throw new AppError(409, 'CURSO_SUSPENSO', 'O curso está suspenso: retome antes de aplicar');
  const { rows: [pr] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr?.active || !['medico', 'enfermeiro'].includes(pr.kind)) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'A dose é aplicada por médico ou enfermeiro ativo');
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data da dose não pode ser futura');
  if (c.ultima && b.data < somaDias(c.ultima, c.interval_weeks * 7 - 7))
    throw new AppError(422, 'INTERVALO_CURTO', `A última dose foi em ${br(c.ultima)}: o intervalo é de ${c.interval_weeks} semanas`);
  if (b.sintomas_mandibula) throw new AppError(422, 'SINTOMA_MANDIBULA', 'Dor, exposição óssea ou mobilidade dentária: suspenda o curso e encaminhe à avaliação odontológica');
  if (b.calcio_corrigido < 8.5) throw new AppError(422, 'HIPOCALCEMIA', `Cálcio corrigido ${num(b.calcio_corrigido)} mg/dL: corrigir antes da dose`);
  if (c.agent === 'denosumabe' && c.indication !== 'hipercalcemia' && !b.calcio_vitamina_d)
    throw new AppError(422, 'CALCIO_VITD_OBRIGATORIO', 'Denosumabe exige cálcio e vitamina D em uso (risco de hipocalcemia)');
  let idade = b.idade;
  if (idade === undefined) {
    if (!c.birth_date) throw new AppError(422, 'IDADE_OBRIGATORIA', 'Paciente sem data de nascimento: informe a idade');
    const [a, m, d] = (c.birth_date as string).split('-').map(Number), [ha, hm, hd] = b.data.split('-').map(Number);
    idade = ha - a - (hm < m || (hm === m && hd < d) ? 1 : 0);
  }
  const crcl = clearance(idade, b.peso, b.creatinina, b.sexo);
  const dose = dosePara(c.agent, c.indication, crcl);
  if (!dose) throw new AppError(422, 'CLEARANCE_BAIXO', `Clearance ${num(crcl)} mL/min: ${AGENTES[c.agent as keyof typeof AGENTES]} não é recomendado abaixo de 30 (considere denosumabe)`);
  const { rows: [r] } = await db.query(
    `INSERT INTO bone_agent_doses (tenant_id, course_id, patient_id, professional_id, given_on, corrected_calcium, creatinine, crcl, dose, calcium_vitd, jaw_symptoms, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [ctx.tenantId, id, c.patient_id, b.profissional_id, b.data, b.calcio_corrigido, b.creatinina, crcl, dose, b.calcio_vitamina_d, b.sintomas_mandibula, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'bone_agent_dose', entityId: r.id, action: 'dose', diff: { curso: c.code, dose, clearance: crcl, calcio: b.calcio_corrigido } });
  return ver(db, ctx, id);
}

export async function invalidar(db: Db, ctx: Ctx, doseId: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [d] } = await db.query(`SELECT course_id, invalidated_at FROM bone_agent_doses WHERE id = $1 FOR UPDATE`, [doseId]);
  if (!d) throw notFound('Dose');
  if (d.invalidated_at) throw new AppError(409, 'JA_INVALIDADA', 'A dose já foi invalidada');
  await db.query(`UPDATE bone_agent_doses SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [doseId, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'bone_agent_dose', entityId: doseId, action: 'invalidacao', reason: b.motivo });
  return ver(db, ctx, d.course_id);
}

export async function suspender(db: Db, ctx: Ctx, id: string, b: z.infer<typeof suspenderSchema>) {
  const { rows: [c] } = await db.query(`SELECT status FROM bone_agent_courses WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Curso de proteção óssea');
  if (c.status !== 'ativo') throw new AppError(409, 'CURSO_NAO_ATIVO', `O curso está ${c.status}`);
  await db.query(`UPDATE bone_agent_courses SET status = 'suspenso', suspended_at = now(), suspended_by = $2, suspend_reason = $3, onj_suspected = onj_suspected OR $4 WHERE id = $1`,
    [id, ator(ctx), b.motivo, b.suspeita_osteonecrose]);
  await audit(db, ctx, { entity: 'bone_agent_course', entityId: id, action: 'suspensao', oldStatus: 'ativo', newStatus: 'suspenso', reason: b.motivo, diff: { suspeita_osteonecrose: b.suspeita_osteonecrose } });
  return ver(db, ctx, id);
}

export async function retomar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [c] } = await db.query(`SELECT status FROM bone_agent_courses WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Curso de proteção óssea');
  if (c.status !== 'suspenso') throw new AppError(409, 'CURSO_NAO_SUSPENSO', 'O curso não está suspenso');
  await db.query(`UPDATE bone_agent_courses SET status = 'ativo', suspended_at = NULL, suspended_by = NULL, suspend_reason = NULL WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'bone_agent_course', entityId: id, action: 'retomada', oldStatus: 'suspenso', newStatus: 'ativo', reason: b.motivo });
  return ver(db, ctx, id);
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { rows: [c] } = await db.query(`SELECT status FROM bone_agent_courses WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Curso de proteção óssea');
  if (c.status === 'encerrado') throw new AppError(409, 'CURSO_ENCERRADO', 'O curso já está encerrado');
  await db.query(`UPDATE bone_agent_courses SET status = 'encerrado', closed_at = now(), closed_by = $2, close_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'bone_agent_course', entityId: id, action: 'encerramento', oldStatus: c.status, newStatus: 'encerrado', reason: b.motivo });
  return ver(db, ctx, id);
}

export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, cursos: await carregar(db, ctx, 'c.patient_id = $1', [p.id]) };
}

export async function painel(db: Db, ctx: Ctx) {
  const cursos = (await carregar(db, ctx, `c.status <> 'encerrado'`, [])).map((c) => ({ ...c, doses: undefined }));
  const hoje = hojeDe(ctx);
  return {
    contagem: { abertos: cursos.length, suspensos: cursos.filter((c) => c.status === 'suspenso').length, suspeita_osteonecrose: cursos.filter((c) => c.suspeita_osteonecrose).length,
      atrasados: cursos.filter((c) => c.ultima_dose && c.proxima_dose && c.proxima_dose < hoje).length, sem_dose: cursos.filter((c) => !c.ultima_dose).length },
    cursos,
  };
}
