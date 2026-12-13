/**
 * Oncofertilidade (ADR-119).
 *  - Abertura: sexo, plano de tratamento, risco gonadotóxico (alto, intermediário, baixo, desconhecido) e o início
 *    previsto do tratamento. Idade reprodutiva: feminino de 12 a 45 anos, masculino de 12 a 55 (a idade vem do cadastro).
 *    Um em andamento por paciente.
 *  - Aconselhamento (médico, enfermeiro ou psicólogo) com a decisão: deseja preservar ou não.
 *  - Quem deseja: encaminhamento ao serviço de reprodução e a preservação (método conforme o sexo) ou o motivo de não
 *    ter sido feita.
 *  - Alertas: aconselhamento pendente com o tratamento a 14 dias ou já iniciado; encaminhado sem preservação com o
 *    tratamento a 7 dias. Aviso quando o aconselhamento ou a preservação são depois do início do tratamento.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const k = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const dia = /^\d{4}-\d{2}-\d{2}$/;
const entre = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

export const FAIXA = { feminino: [12, 45], masculino: [12, 55] } as const;
export const RISCOS = { alto: 'Alto', intermediario: 'Intermediário', baixo: 'Baixo', desconhecido: 'Desconhecido' } as const;
export const METODOS = {
  criopreservacao_oocitos: ['feminino', 'Congelamento de óvulos'], criopreservacao_embrioes: ['feminino', 'Congelamento de embriões'],
  tecido_ovariano: ['feminino', 'Congelamento de tecido ovariano'], supressao_gnrh: ['feminino', 'Supressão ovariana com análogo de GnRH'],
  transposicao_ovariana: ['feminino', 'Transposição ovariana'], criopreservacao_semen: ['masculino', 'Congelamento de sêmen'],
  tecido_testicular: ['masculino', 'Congelamento de tecido testicular'],
} as const;
export const SITUACOES = { pendente: 'Aconselhamento pendente', aconselhado: 'Aconselhado', encaminhado: 'Encaminhado', preservado: 'Preservado',
  nao_deseja: 'Não deseja preservar', nao_realizado: 'Preservação não realizada' } as const;
export const PRAZOS = { ACONSELHAR: 14, PRESERVAR: 7 } as const;

export const aberturaSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  sexo: z.enum(['feminino', 'masculino']),
  plano: z.string().trim().min(3).max(300),
  risco: z.enum(k(RISCOS)),
  inicio_tratamento: z.string().regex(dia).optional(),
}).strict();
export const aconselhamentoSchema = z.object({
  data: z.string().regex(dia), profissional_id: z.string().uuid(), decisao: z.enum(['deseja_preservar', 'nao_deseja']),
  observacao: z.string().trim().min(3).max(1000).optional(),
}).strict();
export const encaminhamentoSchema = z.object({ servico: z.string().trim().min(3).max(120), data: z.string().regex(dia) }).strict();
export const preservacaoSchema = z.object({ metodo: z.enum(k(METODOS)), data: z.string().regex(dia) }).strict();
export const naoRealizadaSchema = z.object({ motivo: z.string().trim().min(3).max(500) }).strict();
export const listaSchema = z.object({ situacao: z.enum(['abertos', 'todos']).default('abertos') });
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

const F_SQL = `SELECT f.*, p.name AS paciente, p.medical_record, pr.name AS profissional FROM fertility_counselings f
  JOIN patients p ON p.id = f.patient_id LEFT JOIN professionals pr ON pr.id = f.counselor_id`;

function alertas(f: any, hoje: string) {
  const al: string[] = [], avisos: string[] = [];
  const ini = f.treatment_start as string | null, resta = ini ? entre(hoje, ini) : null;
  if (f.status === 'pendente' && resta !== null && resta <= PRAZOS.ACONSELHAR) {
    al.push(resta < 0 ? 'Aconselhamento de fertilidade pendente: o tratamento já começou' : `Aconselhar sobre fertilidade antes do tratamento (começa em ${resta} dia(s))`);
  }
  if (f.status === 'encaminhado' && resta !== null && resta <= PRAZOS.PRESERVAR) al.push(`Preservação pendente: o tratamento começa em ${resta} dia(s)`);
  if (f.status === 'aconselhado' && f.decision === 'deseja_preservar') al.push('Deseja preservar: encaminhar ao serviço de reprodução');
  if (ini && f.counseled_on && f.counseled_on > ini) avisos.push('Aconselhamento depois do início do tratamento');
  if (ini && f.preserved_on && f.preserved_on > ini) avisos.push('Preservação depois do início do tratamento');
  return { alertas: al, avisos };
}

function view(f: any, hoje: string) {
  const a = alertas(f, hoje);
  return {
    id: f.id as string, codigo: f.code as string, situacao: f.status as keyof typeof SITUACOES, situacao_nome: SITUACOES[f.status as keyof typeof SITUACOES],
    paciente: { id: f.patient_id as string, nome: f.paciente as string, prontuario: f.medical_record as string },
    sexo: f.sex as 'feminino' | 'masculino', idade: f.age_years as number, plano: f.treatment_plan as string, risco: f.risk as keyof typeof RISCOS,
    inicio_tratamento: f.treatment_start as string | null,
    aconselhamento: f.counseled_on ? { data: f.counseled_on as string, profissional: f.profissional as string, decisao: f.decision as string, observacao: f.counseling_note as string | null } : null,
    encaminhamento: f.referred_on ? { servico: f.referral_service as string, data: f.referred_on as string } : null,
    preservacao: f.preserved_on ? { metodo: f.method as keyof typeof METODOS, nome: METODOS[f.method as keyof typeof METODOS][1], data: f.preserved_on as string } : null,
    nao_realizada: f.not_done_reason as string | null,
    alertas: a.alertas, avisos: a.avisos, criado: { em: f.created_at as Date, por: f.created_by as string },
  };
}

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = hojeDe(ctx);
  const { rows } = await db.query(`${F_SQL} WHERE ($1 = 'todos' OR f.status IN ('pendente','aconselhado','encaminhado'))
    ORDER BY f.treatment_start NULLS LAST, f.created_at LIMIT 300`, [q.situacao]);
  const lista = rows.map((f: any) => view(f, hoje));
  lista.sort((a, b) => b.alertas.length - a.alertas.length);
  const { rows: [i] } = await db.query(
    `SELECT count(*)::int AS casos, count(*) FILTER (WHERE counseled_on IS NOT NULL)::int AS aconselhados,
            count(*) FILTER (WHERE counseled_on IS NOT NULL AND (treatment_start IS NULL OR counseled_on <= treatment_start))::int AS antes,
            count(*) FILTER (WHERE decision = 'deseja_preservar')::int AS desejam, count(*) FILTER (WHERE status = 'preservado')::int AS preservados
       FROM fertility_counselings WHERE created_at > now() - interval '12 months'`);
  const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : null);
  return { casos: lista, contagem: { abertos: lista.filter((x) => ['pendente', 'aconselhado', 'encaminhado'].includes(x.situacao)).length,
    com_alerta: lista.filter((x) => x.alertas.length).length },
    indicadores: { casos_12m: i.casos as number, aconselhado_antes_pct: pct(i.antes, i.aconselhados), deseja_preservar_pct: pct(i.desejam, i.aconselhados),
      preservado_pct: pct(i.preservados, i.desejam) } };
}

export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${F_SQL} WHERE f.patient_id = $1 ORDER BY f.created_at DESC`, [p.id]);
  const hoje = hojeDe(ctx);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, aconselhamentos: rows.map((f: any) => view(f, hoje)) };
}

/** Resumo para o prontuário: o último, com a situação e os alertas. */
export async function fertilidadeDoPaciente(db: Db, ctx: Ctx, patientId: string) {
  const { rows: [f] } = await db.query(`${F_SQL} WHERE f.patient_id = $1 ORDER BY f.created_at DESC LIMIT 1`, [patientId]);
  if (!f) return null;
  const v = view(f, hojeDe(ctx));
  return { codigo: v.codigo, situacao: v.situacao, texto: v.preservacao ? `Fertilidade: ${v.preservacao.nome}` : `Fertilidade: ${v.situacao_nome.toLowerCase()}`, alertas: v.alertas };
}

// ---------------------------------------------------------------- registrar

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `fertilidade_${ano}`]);
  return `FER-${ano}-${String(c.value).padStart(6, '0')}`;
}
async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [f] } = await db.query(`${F_SQL} WHERE f.id = $1`, [id]);
  return view(f, hojeDe(ctx));
}
async function carregar(db: Db, id: string, esperado: string[]) {
  const { rows: [f] } = await db.query(`SELECT * FROM fertility_counselings WHERE id = $1 FOR UPDATE`, [id]);
  if (!f) throw notFound('Aconselhamento de fertilidade');
  if (['preservado', 'nao_deseja', 'nao_realizado'].includes(f.status)) throw new AppError(409, 'ENCERRADO', 'O aconselhamento está encerrado');
  if (!esperado.includes(f.status)) throw new AppError(409, 'FORA_DE_ORDEM', `Situação atual: ${SITUACOES[f.status as keyof typeof SITUACOES]}`);
  return f;
}

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof aberturaSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, birth_date FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (!p.birth_date) throw new AppError(422, 'SEM_NASCIMENTO', 'O cadastro não tem a data de nascimento');
  const hoje = hojeDe(ctx);
  const nasc = String(p.birth_date);
  const idade = Number(hoje.slice(0, 4)) - Number(nasc.slice(0, 4)) - (hoje.slice(5) < nasc.slice(5) ? 1 : 0);
  const [min, max] = FAIXA[b.sexo];
  if (idade < min || idade > max) throw new AppError(422, 'FORA_DA_FAIXA', `Aconselhamento para ${b.sexo === 'feminino' ? 'mulheres' : 'homens'} de ${min} a ${max} anos (idade: ${idade})`);
  const { rows: [aberto] } = await db.query(`SELECT code FROM fertility_counselings WHERE patient_id = $1 AND status IN ('pendente','aconselhado','encaminhado')`, [p.id]);
  if (aberto) throw new AppError(409, 'EM_ANDAMENTO', `Já há um aconselhamento em andamento (${aberto.code})`);
  const code = await codigo(db, ctx);
  const { rows: [f] } = await db.query(
    `INSERT INTO fertility_counselings (tenant_id, code, patient_id, sex, age_years, treatment_plan, risk, treatment_start, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, code, p.id, b.sexo, idade, b.plano, b.risco, b.inicio_tratamento ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'fertility_counseling', entityId: f.id, action: 'abertura', newStatus: 'pendente', diff: { codigo: code, risco: b.risco, idade } });
  return ver(db, ctx, f.id);
}

export async function aconselhar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof aconselhamentoSchema>) {
  const f = await carregar(db, id, ['pendente']);
  if (b.data > hojeDe(ctx) || b.data < new Date(f.created_at).toLocaleDateString('sv-SE', { timeZone: ctx.timezone })) throw new AppError(422, 'DATA_INVALIDA', 'A data fica entre a abertura e hoje');
  const { rows: [pr] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr?.active || !['medico', 'enfermeiro', 'psicologo'].includes(pr.kind)) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'O aconselhamento é de um médico, enfermeiro ou psicólogo ativo');
  const novo = b.decisao === 'nao_deseja' ? 'nao_deseja' : 'aconselhado';
  await db.query(`UPDATE fertility_counselings SET status = $2, counseled_on = $3, counselor_id = $4, decision = $5, counseling_note = $6, updated_at = now(), updated_by = $7 WHERE id = $1`,
    [id, novo, b.data, b.profissional_id, b.decisao, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'fertility_counseling', entityId: id, action: 'aconselhamento', oldStatus: 'pendente', newStatus: novo, diff: { decisao: b.decisao } });
  return ver(db, ctx, id);
}

export async function encaminhar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encaminhamentoSchema>) {
  const f = await carregar(db, id, ['aconselhado']);
  if (b.data > hojeDe(ctx) || b.data < f.counseled_on) throw new AppError(422, 'DATA_INVALIDA', 'A data fica entre o aconselhamento e hoje');
  await db.query(`UPDATE fertility_counselings SET status = 'encaminhado', referral_service = $2, referred_on = $3, updated_at = now(), updated_by = $4 WHERE id = $1`,
    [id, b.servico, b.data, ator(ctx)]);
  await audit(db, ctx, { entity: 'fertility_counseling', entityId: id, action: 'encaminhamento', oldStatus: 'aconselhado', newStatus: 'encaminhado' });
  return ver(db, ctx, id);
}

export async function registrarPreservacao(db: Db, ctx: Ctx, id: string, b: z.infer<typeof preservacaoSchema>) {
  const f = await carregar(db, id, ['encaminhado']);
  if (METODOS[b.metodo][0] !== f.sex) throw new AppError(422, 'METODO_INVALIDO', `${METODOS[b.metodo][1]} não se aplica ao sexo ${f.sex}`);
  if (b.data > hojeDe(ctx) || b.data < f.referred_on) throw new AppError(422, 'DATA_INVALIDA', 'A data fica entre o encaminhamento e hoje');
  await db.query(`UPDATE fertility_counselings SET status = 'preservado', method = $2, preserved_on = $3, updated_at = now(), updated_by = $4 WHERE id = $1`,
    [id, b.metodo, b.data, ator(ctx)]);
  await audit(db, ctx, { entity: 'fertility_counseling', entityId: id, action: 'preservacao', oldStatus: 'encaminhado', newStatus: 'preservado', diff: { metodo: b.metodo } });
  return ver(db, ctx, id);
}

export async function naoRealizada(db: Db, ctx: Ctx, id: string, b: z.infer<typeof naoRealizadaSchema>) {
  const f = await carregar(db, id, ['aconselhado', 'encaminhado']);
  if (f.status === 'aconselhado') throw new AppError(409, 'FORA_DE_ORDEM', 'Encaminhe antes de registrar que a preservação não foi feita');
  await db.query(`UPDATE fertility_counselings SET status = 'nao_realizado', not_done_reason = $2, updated_at = now(), updated_by = $3 WHERE id = $1`, [id, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'fertility_counseling', entityId: id, action: 'nao_realizada', oldStatus: 'encaminhado', newStatus: 'nao_realizado', reason: b.motivo });
  return ver(db, ctx, id);
}
