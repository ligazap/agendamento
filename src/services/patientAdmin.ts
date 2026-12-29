/** Cadastro de pacientes pela recepção (Web UI): busca, cadastro completo e edição auditada. */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { isValidCpf, maskCpf, maskPhone, normalizePhone } from '../lib/format.js';
import { cnsValido } from '../lib/cns.js';
import { audit } from './audit.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
/** Campo opcional em que "" (input vazio no formulário) vira null. */
const blankToNull = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => (v === '' ? null : v), s.nullable().optional());

const cpfSchema = z.string().transform((v) => v.replace(/\D/g, '')).refine(isValidCpf, 'CPF inválido');
/** Origem do paciente (ADR-562). */
export const ORIGENS = { indicacao_medica: 'Indicação médica', convenio: 'Convênio', paciente_familia: 'Indicação de paciente ou familiar', site: 'Site',
  redes_sociais: 'Redes sociais', google: 'Busca na internet', whatsapp: 'WhatsApp', outro_hospital: 'Outro hospital', evento: 'Evento ou campanha', outro: 'Outro' } as const;
export const DOCS_ESTRANGEIRO = { passaporte: 'Passaporte', crnm: 'RNE/CRNM', outro: 'Outro documento' } as const;
const pacienteBase = z.object({
  nome: z.string().trim().min(3, 'informe o nome completo'),
  // sem CPF só o estrangeiro com documento (ADR-561)
  cpf: blankToNull(cpfSchema),
  data_nascimento: dateStr,
  telefone: z.string().transform(normalizePhone).refine((v) => /^\+\d{10,15}$/.test(v), 'telefone inválido (DDD + número)'),
  email: blankToNull(z.string().trim().email('e-mail inválido')),
  prontuario: blankToNull(z.string().trim().min(1)),
  convenio_id: blankToNull(z.string().uuid()),
  plano_id: blankToNull(z.string().uuid()),
  carteirinha: blankToNull(z.string().trim()),
  carteirinha_validade: blankToNull(dateStr),
  cns: blankToNull(z.string().transform((v) => v.replace(/\D/g, '')).refine(cnsValido, 'CNS inválido (15 dígitos do Cartão Nacional de Saúde)')),
  nome_social: blankToNull(z.string().trim().min(2, 'nome social muito curto').max(120)),
  acomodacao: blankToNull(z.enum(['enfermaria', 'apartamento'])),
  // cadastro completo (ADR-525): o que o SUS, a TISS e a recepção pedem
  sexo: blankToNull(z.enum(['F', 'M'])),
  nome_mae: blankToNull(z.string().trim().min(3, 'informe o nome completo da mãe').max(120)),
  raca_cor: blankToNull(z.enum(['branca', 'preta', 'parda', 'amarela', 'indigena', 'sem_informacao'])),
  cep: blankToNull(z.string().transform((v) => v.replace(/\D/g, '')).refine((v) => /^\d{8}$/.test(v), 'CEP com 8 dígitos')),
  logradouro: blankToNull(z.string().trim().max(150)),
  numero: blankToNull(z.string().trim().max(15)),
  complemento: blankToNull(z.string().trim().max(80)),
  bairro: blankToNull(z.string().trim().max(80)),
  cidade: blankToNull(z.string().trim().max(80)),
  uf: blankToNull(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'UF com 2 letras')),
  telefone2: blankToNull(z.string().transform(normalizePhone).refine((v) => /^\+\d{10,15}$/.test(v), 'segundo telefone inválido (DDD + número)')),
  contato_emergencia: blankToNull(z.string().trim().min(2).max(120)),
  telefone_emergencia: blankToNull(z.string().transform(normalizePhone).refine((v) => /^\+\d{10,15}$/.test(v), 'telefone de emergência inválido (DDD + número)')),
  parentesco_emergencia: blankToNull(z.string().trim().max(40)),
  // paciente estrangeiro (ADR-561), origem (ADR-562) e adesão ao plano para a carência (ADR-563)
  documento_tipo: blankToNull(z.enum(['passaporte', 'crnm', 'outro'])),
  documento_numero: blankToNull(z.string().trim().toUpperCase().regex(/^[A-Z0-9./-]{3,30}$/, 'documento com 3 a 30 letras e números')),
  nacionalidade: blankToNull(z.string().trim().min(2).max(60)),
  origem: blankToNull(z.enum(Object.keys(ORIGENS) as [keyof typeof ORIGENS])),
  origem_detalhe: blankToNull(z.string().trim().min(2, 'detalhe muito curto').max(120)),
  carteirinha_desde: blankToNull(dateStr),
});
const docPar = (b: { documento_tipo?: string | null; documento_numero?: string | null }) => !b.documento_tipo === !b.documento_numero;
export const patientCreateSchema = pacienteBase
  .refine((b) => !!b.cpf || (!!b.documento_tipo && !!b.documento_numero), { message: 'informe o CPF ou, para estrangeiro, o documento', path: ['cpf'] })
  .refine(docPar, { message: 'informe o tipo e o número do documento', path: ['documento_numero'] });
/** Campos que ficam em patients_data, fora da view cifrada (migrations 167, 200 e 244). */
const EXTRAS = [['nome_social', 'social_name'], ['acomodacao', 'accommodation'], ['sexo', 'sex'], ['nome_mae', 'mother_name'],
  ['raca_cor', 'race_color'], ['cep', 'address_zip'], ['logradouro', 'address_street'], ['numero', 'address_number'],
  ['complemento', 'address_complement'], ['bairro', 'address_district'], ['cidade', 'address_city'], ['uf', 'address_state'],
  ['telefone2', 'phone2'], ['contato_emergencia', 'emergency_name'], ['telefone_emergencia', 'emergency_phone'],
  ['parentesco_emergencia', 'emergency_relation'], ['documento_tipo', 'foreign_doc_type'], ['documento_numero', 'foreign_doc_number'],
  ['nacionalidade', 'nationality'], ['origem', 'origin'], ['origem_detalhe', 'origin_detail'], ['carteirinha_desde', 'card_since']] as const;
// na edição, o CPF vazio não apaga (fica como está)
export const patientUpdateSchema = pacienteBase.partial().extend({ cpf: z.preprocess((v) => (v === '' || v === null ? undefined : v), cpfSchema.optional()) })
  .refine((b) => (b.documento_tipo === undefined && b.documento_numero === undefined) || docPar(b), { message: 'informe o tipo e o número do documento', path: ['documento_numero'] });
export const patientCreateShape = pacienteBase.shape;
type CreateInput = z.infer<typeof patientCreateSchema>;
type UpdateInput = z.infer<typeof patientUpdateSchema>;

const COLS = `p.id, p.name AS nome, p.cpf, p.birth_date::text AS data_nascimento, p.phone_whatsapp AS telefone, p.email,
  p.medical_record AS prontuario, p.insurer_id AS convenio_id, i.name AS convenio, p.plan_id AS plano_id, pl.name AS plano,
  p.card_number AS carteirinha, p.card_valid_until::text AS carteirinha_validade, p.cns,
  ${EXTRAS.map(([k, c]) => (c === 'card_since' ? `pd.${c}::text AS ${k}` : `pd.${c} AS ${k}`)).join(', ')},
  -- o que falta para o cadastro ficar completo (ADR-525): a recepção completa na chegada
  array_remove(ARRAY[CASE WHEN pd.mother_name IS NULL THEN 'nome da mãe' END, CASE WHEN pd.sex IS NULL THEN 'sexo' END,
    CASE WHEN pd.race_color IS NULL THEN 'raça/cor' END, CASE WHEN pd.address_zip IS NULL OR pd.address_number IS NULL THEN 'endereço' END], NULL) AS cadastro_pendente,
  pd.merged_into AS unificado_em,
  -- contato conferido (ADR-573) e agendamento restrito à equipe (ADR-574)
  to_char(pd.contact_checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS contato_conferido_em, pd.contact_checked_by AS contato_conferido_por,
  pd.booking_restricted AS agendamento_restrito, pd.booking_restricted_reason AS agendamento_restrito_motivo`;
// nome social e acomodação ficam em patients_data, fora da view cifrada (migration 200)
const FROM = `FROM patients p JOIN patients_data pd ON pd.id = p.id LEFT JOIN insurers i ON i.id = p.insurer_id LEFT JOIN insurance_plans pl ON pl.id = p.plan_id`;

const dataExiste = (d: string) => { const x = new Date(`${d}T12:00:00Z`); return !Number.isNaN(+x) && x.toISOString().slice(0, 10) === d; };
const SEM_ACENTO = (c: string) => `translate(lower(${c}), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')`;
const semAcento = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Busca de paciente, nesta ordem (ADR-708): CPF (completo ou parte), nome (completo ou só algumas palavras, com ou sem acento; vale o
 *  nome social) e, por último, o prontuário exato. Também telefone, documento de estrangeiro e data de nascimento. Máx. 30 resultados. */
export async function searchPatients(db: Db, term: string, nascimento?: string) {
  // data de nascimento (ADR-707): sozinha, no campo próprio ou digitada junto do nome ("Maria 14/03/1968")
  const data = term.match(/(?:^|\s)(\d{2})\/(\d{2})\/(\d{4})(?=\s|$)/);
  const nasc = nascimento ?? (data ? `${data[3]}-${data[2]}-${data[1]}` : null);
  if (nasc && !dataExiste(nasc)) throw new AppError(422, 'DATA_INVALIDA', 'Data de nascimento inválida');
  const t = (data ? term.replace(data[0], ' ') : term).trim();
  if (nasc && !t) return (await db.query(`SELECT ${COLS} ${FROM} WHERE p.birth_date = $1 AND pd.merged_into IS NULL ORDER BY p.name LIMIT 50`, [nasc])).rows;
  const digits = t.replace(/\D/g, '');
  let where: string;
  let arg: string | string[];
  if (/^[\d.\-\s]+$/.test(t) && digits.length === 11 && isValidCpf(digits)) {
    where = 'p.cpf_hash = private.pii_hash($1)'; arg = digits;
  } else if (/^[+\d()\-\s]+$/.test(t) && digits.length >= 10) {
    where = 'p.phone_hash = private.pii_hash($1)'; arg = normalizePhone(t);
  } else {
    // só dígitos (e pontuação de CPF): parte do CPF; senão, parte do nome
    const soCpf = /^[\d.\-\s]+$/.test(t) && digits.length >= 3;
    where = soCpf ? 'p.cpf LIKE $1' : `(${SEM_ACENTO('p.name')} LIKE ALL($1::text[]) OR ${SEM_ACENTO('pd.social_name')} LIKE ALL($1::text[]))`;
    arg = soCpf ? `%${digits}%` : semAcento(t).split(/\s+/).filter(Boolean).map((w) => `%${w.replace(/[%_\\]/g, (c) => '\\' + c)}%`);
  }
  // o prontuário (inteiro, ou só o número dele) é a última opção: vem depois de quem casou pelo CPF ou pelo nome
  const PRONT = `($4 <> '' AND (upper(p.medical_record) = $4 OR ($7 <> '' AND p.medical_record ~ ('^[A-Za-z]+-0*' || $7 || '$'))))`;
  // o cadastro unificado em outro (ADR-534) sai da busca
  // documento de estrangeiro (ADR-561): o número exato
  const doc = t.toUpperCase().replace(/\s+/g, '');
  return (await db.query(`SELECT ${COLS} ${FROM} WHERE ((${where}) OR ($2 <> '' AND pd.foreign_doc_number = $2) OR ${PRONT}) AND ($3::date IS NULL OR p.birth_date = $3) AND pd.merged_into IS NULL
      ORDER BY (${PRONT}) IS TRUE, ${SEM_ACENTO('p.name')} = $5 DESC, ${SEM_ACENTO('p.name')} LIKE $6 || '%' DESC, p.name LIMIT 30`,
    [arg, /^[A-Z0-9./-]{3,30}$/.test(doc) && /[A-Z]/.test(doc) ? doc : '', nasc, /\d/.test(doc) ? doc : '', semAcento(t), semAcento(t).replace(/[%_\\]/g, (c) => '\\' + c), /^\d{4,}$/.test(t) ? t.replace(/^0+(?=\d)/, '') : ''])).rows;
}

/** O paciente do prontuário exato (zero ou um), sem o cadastro unificado em outro. */
export async function patientByRecord(db: Db, prontuario: string) {
  return (await db.query(`SELECT ${COLS} ${FROM} WHERE p.medical_record = $1 AND pd.merged_into IS NULL`, [prontuario])).rows;
}

export async function getPatient(db: Db, id: string) {
  const { rows } = await db.query(`SELECT ${COLS} ${FROM} WHERE p.id = $1`, [id]);
  if (!rows[0]) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', 'Paciente não encontrado');
  return rows[0];
}

async function checkPlan(db: Db, convenioId?: string | null, planoId?: string | null) {
  if (planoId && !convenioId) throw new AppError(422, 'PLANO_SEM_CONVENIO', 'Escolha o convênio do plano');
  if (convenioId && !(await db.query(`SELECT 1 FROM insurers WHERE id = $1 AND active`, [convenioId])).rowCount)
    throw new AppError(422, 'CONVENIO_INVALIDO', 'Convênio não encontrado ou inativo');
  if (planoId && !(await db.query(`SELECT 1 FROM insurance_plans WHERE id = $1 AND insurer_id = $2`, [planoId, convenioId])).rowCount)
    throw new AppError(422, 'PLANO_INVALIDO', 'O plano não pertence a esse convênio');
}

/** Executa sob SAVEPOINT e traduz violação de unicidade (CPF/prontuário) em erro amigável. */
async function guarded<T>(db: Db, fn: () => Promise<T>): Promise<T> {
  await db.query('SAVEPOINT patient_write');
  try {
    const out = await fn();
    await db.query('RELEASE SAVEPOINT patient_write');
    return out;
  } catch (e: any) {
    await db.query('ROLLBACK TO SAVEPOINT patient_write');
    if (e?.code === '23505' && String(e.constraint).includes('cpf'))
      throw new AppError(409, 'PACIENTE_JA_EXISTE', 'Já existe paciente com este CPF');
    if (e?.code === '23505' && String(e.constraint).includes('foreign_doc'))
      throw new AppError(409, 'DOCUMENTO_EM_USO', 'Já existe paciente com este documento');
    if (e?.code === '23505' && String(e.constraint).includes('medical_record'))
      throw new AppError(409, 'PRONTUARIO_EM_USO', 'Este prontuário já é de outro paciente');
    throw e;
  }
}

/** Grava os campos de patients_data que vieram no corpo (undefined = não mexe). */
async function gravarExtras(db: Db, id: string, b: UpdateInput | CreateInput) {
  const sets: string[] = [];
  const vals: unknown[] = [id];
  for (const [k, col] of EXTRAS) {
    const v = (b as Record<string, unknown>)[k];
    if (v === undefined) continue;
    vals.push(v); sets.push(`${col} = $${vals.length}`);
  }
  if (sets.length) await db.query(`UPDATE patients_data SET ${sets.join(', ')} WHERE id = $1`, vals);
}

export async function createPatient(db: Db, ctx: Ctx, b: CreateInput) {
  await checkPlan(db, b.convenio_id, b.plano_id);
  const id = await guarded(db, async () => (await db.query(
    `INSERT INTO patients (tenant_id, name, cpf, birth_date, phone_whatsapp, email, medical_record,
                           insurer_id, plan_id, card_number, card_valid_until, cns)
     VALUES ($1,$2,$3,$4,$5,$6, coalesce($7, 'PR-' || lpad(nextval('patient_mrn_seq')::text, 6, '0')), $8,$9,$10,$11,$12)
     RETURNING id`,
    [ctx.tenantId, b.nome, b.cpf, b.data_nascimento, b.telefone, b.email ?? null, b.prontuario ?? null,
     b.convenio_id ?? null, b.plano_id ?? null, b.carteirinha ?? null, b.carteirinha_validade ?? null, b.cns ?? null])).rows[0].id);
  await guarded(db, () => gravarExtras(db, id, b));
  await audit(db, ctx, { entity: 'patient', entityId: id, action: 'cadastro', newStatus: 'ativo', reason: 'Cadastro pela recepção' });
  return getPatient(db, id);
}

const COLUMN: Record<string, string> = {
  nome: 'name', cpf: 'cpf', data_nascimento: 'birth_date', telefone: 'phone_whatsapp', email: 'email',
  prontuario: 'medical_record', carteirinha: 'card_number', carteirinha_validade: 'card_valid_until', cns: 'cns',
};

export async function updatePatient(db: Db, ctx: Ctx, id: string, b: UpdateInput) {
  const before = await getPatient(db, id);
  // Trocar o convênio sem informar plano limpa o plano antigo (ele pertencia ao convênio anterior).
  const convenio = b.convenio_id !== undefined ? b.convenio_id : before.convenio_id;
  const plano = b.plano_id !== undefined ? b.plano_id : b.convenio_id !== undefined ? null : before.plano_id;
  await checkPlan(db, convenio, plano);

  const sets: string[] = [];
  const vals: unknown[] = [id];
  for (const [k, col] of Object.entries(COLUMN)) {
    const v = (b as Record<string, unknown>)[k];
    if (v === undefined || (k === 'prontuario' && !v)) continue;   // prontuário nunca fica vazio
    vals.push(v); sets.push(`${col} = $${vals.length}`);
  }
  vals.push(convenio ?? null); sets.push(`insurer_id = $${vals.length}`);
  vals.push(plano ?? null); sets.push(`plan_id = $${vals.length}`);
  await guarded(db, () => db.query(`UPDATE patients SET ${sets.join(', ')} WHERE id = $1`, vals));
  await guarded(db, () => gravarExtras(db, id, b));

  const after = await getPatient(db, id);
  const diff = Object.fromEntries(Object.keys(after)
    .filter((k) => k !== 'cadastro_pendente' && k !== 'unificado_em' && after[k] !== before[k])
    // CPF e telefone ficam cifrados no banco: a auditoria guarda só a forma mascarada
    .map((k) => [k, k === 'cpf' ? { de: maskCpf(before[k]), para: maskCpf(after[k]) }
                  : ['telefone', 'telefone2', 'telefone_emergencia'].includes(k) ? { de: maskPhone(before[k]), para: maskPhone(after[k]) } : { de: before[k], para: after[k] }]));
  if (Object.keys(diff).length)
    await audit(db, ctx, { entity: 'patient', entityId: id, action: 'atualizacao_cadastro', diff });
  return after;
}

// ------------------------------------------------------------------ possível cadastro duplicado (ADR-526)
export const duplicadosSchema = z.object({
  nome: z.string().trim().min(3).max(120),
  data_nascimento: dateStr.optional(),
  telefone: z.string().optional(),
  ignorar: z.string().uuid().optional(),   // na edição, o próprio paciente
});
const normNome = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ')
  .split(/\s+/).filter((t) => t.length > 2 && !['das', 'dos', 'del'].includes(t));
/** Nomes parecidos: o mesmo primeiro nome e ao menos metade dos sobrenomes em comum (ordem e acento não importam). */
export function nomesParecidos(a: string, b: string) {
  const x = normNome(a), y = normNome(b);
  if (!x.length || !y.length || x[0] !== y[0]) return false;
  const comum = x.filter((t) => y.includes(t)).length;
  return comum >= 2 ? comum / Math.max(x.length, y.length) >= 0.5 : x.length === 1 && y.length === 1;
}
/** Antes de cadastrar: pacientes com nome parecido e o mesmo nascimento, ou com o mesmo telefone. Não bloqueia: a recepção decide. */
export async function possiveisDuplicados(db: Db, q: z.infer<typeof duplicadosSchema>) {
  const tel = q.telefone ? normalizePhone(q.telefone) : '';
  const { rows } = await db.query(
    `SELECT ${COLS} ${FROM}
      WHERE (($1::date IS NOT NULL AND p.birth_date = $1::date) OR ($2 <> '' AND p.phone_hash = private.pii_hash($2))) AND pd.merged_into IS NULL
      -- mesmo primeiro nome primeiro: numa data comum (01/01) há centenas de pacientes
      ORDER BY translate(lower(p.name), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') LIKE $3 || ' %' DESC, p.name LIMIT 200`,
    [q.data_nascimento ?? null, /^\+\d{10,15}$/.test(tel) ? tel : '', normNome(q.nome)[0] ?? '']);
  return rows.filter((p) => p.id !== q.ignorar).map((p) => {
    const motivos = [] as string[];
    if (q.data_nascimento && p.data_nascimento === q.data_nascimento && nomesParecidos(q.nome, p.nome)) motivos.push('nome parecido e o mesmo nascimento');
    if (tel && p.telefone === tel) motivos.push('o mesmo telefone');
    return { id: p.id, nome: p.nome, cpf: maskCpf(p.cpf), data_nascimento: p.data_nascimento, prontuario: p.prontuario, motivos };
  }).filter((p) => p.motivos.length).slice(0, 10);
}
