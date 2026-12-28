/**
 * Alergia, repetição e interação na prescrição (ADR-675): receita, prescrição de horário e quimioterapia oral.
 *  - Exige justificativa (409 ALERTA_DE_PRESCRICAO sem ela): alergia ativa do prontuário que casa com o nome ou com um
 *    grupo validado; interação contraindicada ou grave; o mesmo medicamento repetido no documento ou ainda em uso no
 *    mesmo lugar. Só avisa: interação moderada, mesmo grupo, repetido em outro lugar e alergias não verificadas.
 *  - Em uso: prescrição de horário ativa, receita não cancelada dentro da duração, última conciliação concluída (o que
 *    foi mantido ou ajustado), quimioterapia validada nos últimos 30 dias e quimioterapia oral ativa.
 *  - Grupos e interações são da farmácia: nascem "em revisão" e só entram na conferência depois de validados.
 *  - A justificativa fica gravada com os alertas mostrados (só inserção).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { alergiasQueCasam, normaliza } from './prontuario.js';
import { FUSO_SQL, HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
/** Receita sem duração informada conta como em uso por este prazo (só para avisar). */
export const DIAS_SEM_DURACAO = 30;
/** Faltando até este prazo para acabar, a receita nova é renovação: não exige justificativa. */
export const DIAS_RENOVACAO = 7;
export const GRAVIDADES = { contraindicada: 'Contraindicada', grave: 'Grave', moderada: 'Moderada' } as const;
export const ORIGENS = { receita: 'Receita', enfermagem: 'Prescrição de horário', quimio_oral: 'Quimioterapia oral' } as const;
export type Origem = keyof typeof ORIGENS;

export const justificativaCampo = z.string().trim().min(10).max(500).optional();
const termo = z.string().trim().min(3).max(80);
export const grupoSchema = z.object({ nome: termo, medicamentos: z.array(termo).min(1).max(60) }).strict();
export const interacaoSchema = z.object({ a: termo, b: termo, gravidade: z.enum(['contraindicada', 'grave', 'moderada']),
  efeito: z.string().trim().min(5).max(300), conduta: z.string().trim().min(5).max(300).optional() }).strict();
export const inativarSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const conferirSchema = z.object({ origem: z.enum(['receita', 'enfermagem', 'quimio_oral']), paciente_id: z.string().uuid().optional(), protocolo: z.string().trim().min(3).max(40).optional(),
  medicamentos: z.array(z.string().trim().min(2).max(200)).min(1).max(20) }).strict()
  .refine((b) => !!b.paciente_id !== !!b.protocolo, { message: 'Informe o paciente ou o protocolo do atendimento' });

// ---------------------------------------------------------------- comparação de nomes

const limpo = (s: string) => normaliza(s).replace(/[^a-z0-9]+/g, ' ').trim();
/** O termo aparece inteiro no nome ("ferro" não casa com "interferon"). */
const contem = (nome: string, t: string) => ` ${limpo(nome)} `.includes(` ${limpo(t)} `);
const FORMAS = new Set(`comprimido comprimidos cp cps capsula capsulas drageas gotas xarope solucao suspensao oral injetavel ampola ampolas frasco frascos creme pomada
  gel spray supositorio adesivo sache envelope mg mcg g kg ml l ui mui mg/ml de do da em para com liberacao prolongada revestido revestidos
  sodica sodico potassica potassico calcica calcico cloridrato sulfato maleato fosfato besilato tartarato bromidrato mesilato acetato succinato hemitartarato citrato
  dissodico monoidratada monoidratado magnesica bolus infusor`.split(/\s+/));
/** Palavras do princípio ativo, sem dose, unidade, forma e sal. */
export function principio(nome: string): string[] {
  return limpo(nome).split(' ').filter((p) => p && !/^\d/.test(p) && !FORMAS.has(p));
}
/** O mesmo princípio ativo, ou uma associação que o contém. */
export function mesmoMedicamento(a: string, b: string) {
  const [x, y] = [principio(a), principio(b)].sort((m, n) => m.length - n.length);
  return x.length > 0 && x.every((p) => y.includes(p));
}

// ---------------------------------------------------------------- em uso

type EmUso = { nome: string; onde: Origem | 'conciliacao' | 'quimioterapia'; ref: string; certo: boolean };
const ONDE: Record<EmUso['onde'], string> = { ...ORIGENS, conciliacao: 'uso em casa (conciliação)', quimioterapia: 'quimioterapia' };

async function emUso(db: Db, patientId: string): Promise<EmUso[]> {
  const { rows } = await db.query(
    `SELECT drug AS nome, 'enfermagem' AS onde, 'até ' || to_char(ends_at AT TIME ZONE ${FUSO_SQL}, 'DD/MM') AS ref, true AS certo
       FROM med_orders WHERE patient_id = $1 AND active AND ends_at > now()
     UNION ALL
     SELECT i->>'medicamento', 'receita', r.code,
            (i->>'duracao_dias') IS NOT NULL AND (r.issued_at AT TIME ZONE ${FUSO_SQL})::date + (i->>'duracao_dias')::int > ${HOJE_SQL} + ${DIAS_RENOVACAO}
       FROM outpatient_prescriptions r CROSS JOIN LATERAL jsonb_array_elements(r.items) i
      WHERE r.patient_id = $1 AND r.cancelled_at IS NULL
        AND (r.issued_at AT TIME ZONE ${FUSO_SQL})::date + coalesce((i->>'duracao_dias')::int, ${DIAS_SEM_DURACAO}) > ${HOJE_SQL}
     UNION ALL
     SELECT i.drug, 'conciliacao', m.code, false
       FROM (SELECT id, code FROM med_reconciliations WHERE patient_id = $1 AND status = 'concluida' ORDER BY concluded_at DESC LIMIT 1) m
       JOIN med_reconciliation_items i ON i.reconciliation_id = m.id AND i.removed_reason IS NULL AND i.decision IN ('manter','ajustar')
     UNION ALL
     SELECT i.drug, 'quimioterapia', q.code, false FROM chemo_prescriptions q JOIN chemo_prescription_items i ON i.prescription_id = q.id
      WHERE q.patient_id = $1 AND q.status = 'validada' AND q.prescribed_at > now() - interval '30 days'
     UNION ALL
     SELECT drug, 'quimio_oral', code, true FROM oral_chemo_treatments WHERE patient_id = $1 AND status = 'ativo'`, [patientId]);
  return rows as EmUso[];
}

// ---------------------------------------------------------------- conferência

export type Alerta = { tipo: 'alergia' | 'interacao' | 'repetido' | 'grupo' | 'alergias_nao_verificadas'; exige: boolean; texto: string };

export async function avaliar(db: Db, patientId: string, origem: Origem, nomes: string[]): Promise<Alerta[]> {
  const usos = await emUso(db, patientId);
  const { rows: grupos } = await db.query(`SELECT name, members FROM drug_groups WHERE status = 'validada' ORDER BY name`);
  const { rows: regras } = await db.query(`SELECT drug_a, drug_b, severity, effect, management FROM drug_interactions WHERE status = 'validada'`);
  const { rows: [pac] } = await db.query(
    `SELECT no_known_allergies, EXISTS (SELECT 1 FROM patient_allergies a WHERE a.patient_id = p.id AND a.status = 'ativa') AS tem FROM patients p WHERE id = $1`, [patientId]);
  const { rows: alergias } = await db.query(`SELECT substance, severity, reaction FROM patient_allergies WHERE patient_id = $1 AND status = 'ativa'`, [patientId]);
  const noGrupo = (g: any, nome: string) => [g.name, ...g.members].some((m: string) => contem(nome, m));
  const out: Alerta[] = [];
  const por = (tipo: Alerta['tipo'], exige: boolean, texto: string) => { if (!out.some((a) => a.texto === texto)) out.push({ tipo, exige, texto }); };

  // alergia: pelo nome e pelos grupos validados (alergia a penicilina × amoxicilina)
  for (const n of nomes) {
    const diretas = await alergiasQueCasam(db, patientId, [n]);
    for (const a of diretas) por('alergia', true, `ALERGIA a ${a.substancia} (${a.gravidade}: ${a.reacao}): ${n}`);
    for (const a of alergias) {
      if (diretas.some((d) => d.substancia === a.substance)) continue;
      const g = grupos.find((x: any) => noGrupo(x, n) && (noGrupo(x, a.substance) || [x.name, ...x.members].some((m: string) => contem(m, a.substance))));
      if (g) por('alergia', true, `ALERGIA a ${a.substance} (${a.severity}: ${a.reaction}): ${n} é do mesmo grupo (${g.name})`);
    }
  }
  if (pac && !pac.tem && !pac.no_known_allergies) por('alergias_nao_verificadas', false, 'Alergias não verificadas: registre no prontuário as alergias ou que o paciente nega');

  // pares: os itens novos entre si e com o que já está em uso
  type Par = { a: string; b: string; uso?: EmUso };
  const pares: Par[] = [];
  nomes.forEach((a, i) => { nomes.slice(i + 1).forEach((b) => pares.push({ a, b })); usos.forEach((u) => pares.push({ a, b: u.nome, uso: u })); });
  // a regra pode citar um medicamento ou o nome de um grupo validado
  const casa = (t: string, nome: string) => { const g = grupos.find((x: any) => limpo(x.name) === limpo(t)); return g ? noGrupo(g, nome) : contem(nome, t); };
  for (const { a, b, uso } of pares) {
    const com = uso ? `${b} (${ONDE[uso.onde]}, ${uso.ref})` : b;
    if (mesmoMedicamento(a, b)) {
      const exige = !uso || (uso.onde === origem && uso.certo);
      por('repetido', exige, uso ? `REPETIDO: ${a} já está em uso: ${com}` : `REPETIDO: ${a} e ${b} na mesma prescrição`);
      continue;
    }
    const inter = regras.filter((r: any) => (casa(r.drug_a, a) && casa(r.drug_b, b)) || (casa(r.drug_a, b) && casa(r.drug_b, a)));
    for (const r of inter)
      por('interacao', r.severity !== 'moderada', `INTERAÇÃO ${GRAVIDADES[r.severity as keyof typeof GRAVIDADES].toUpperCase()}: ${a} × ${com}: ${r.effect}${r.management ? `. Conduta: ${r.management}` : ''}`);
    const g = grupos.find((x: any) => noGrupo(x, a) && noGrupo(x, b));
    if (g && !inter.length) por('grupo', false, `Mesmo grupo (${g.name}): ${a} e ${com}`);
  }
  return out.sort((x, y) => Number(y.exige) - Number(x.exige));
}

/** Confere antes de gravar. Com alerta que exige justificativa e sem ela, 409 com os alertas. */
export async function exigir(db: Db, ctx: Ctx, patientId: string, origem: Origem, nomes: string[], justificativa?: string) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('prescricao:' || $1))`, [patientId]);   // duas prescrições ao mesmo tempo se enxergam
  const alertas = await avaliar(db, patientId, origem, nomes);
  const fortes = alertas.filter((a) => a.exige);
  if (fortes.length && !justificativa)
    throw new AppError(409, 'ALERTA_DE_PRESCRICAO', `${fortes[0].texto}${fortes.length > 1 ? ` (e mais ${fortes.length - 1})` : ''}. Troque o medicamento ou informe a justificativa`, { alertas });
  return { alertas, fortes, justificativa: fortes.length ? justificativa! : null };
}
/** Grava a justificativa junto do registro criado. */
export async function registrar(db: Db, ctx: Ctx, patientId: string, origem: Origem, recordId: string, r: Awaited<ReturnType<typeof exigir>>) {
  if (!r.justificativa) return;
  const { rows: [o] } = await db.query(
    `INSERT INTO prescription_overrides (tenant_id, patient_id, origin, record_id, alerts, justification, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, patientId, origem, recordId, JSON.stringify(r.fortes.map((a) => ({ tipo: a.tipo, texto: a.texto }))), r.justificativa, ator(ctx)]);
  await audit(db, ctx, { entity: 'prescription_override', entityId: o.id, action: 'justificativa', reason: r.justificativa,
    diff: { origem, registro: recordId, tipos: [...new Set(r.fortes.map((a) => a.tipo))] } });
}

export async function conferir(db: Db, b: z.infer<typeof conferirSchema>) {
  const { rows: [p] } = b.paciente_id ? await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id])
    : await db.query(`SELECT patient_id AS id FROM appointments WHERE protocol = upper($1)`, [b.protocolo]);
  if (!p) throw notFound(b.paciente_id ? 'Paciente' : 'Atendimento');
  const alertas = await avaliar(db, p.id, b.origem, b.medicamentos);
  return { alertas, exige_justificativa: alertas.some((a) => a.exige) };
}

// ---------------------------------------------------------------- regras da farmácia

/** Ponto de partida para a farmácia revisar. Nada disto vale antes de validado, um a um, no hospital. */
const SUGESTAO_GRUPOS: [string, string][] = [
  ['Penicilinas', 'penicilina,benzilpenicilina,amoxicilina,ampicilina,oxacilina,piperacilina'],
  ['Cefalosporinas', 'cefalosporina,cefalexina,cefadroxila,cefazolina,cefuroxima,ceftriaxona,ceftazidima,cefepima'],
  ['Sulfas', 'sulfa,sulfonamida,sulfametoxazol,sulfadiazina,bactrim'],
  ['Anti-inflamatórios (AINE)', 'aine,anti-inflamatorio,ibuprofeno,diclofenaco,naproxeno,cetoprofeno,cetorolaco,meloxicam,nimesulida,tenoxicam,piroxicam,indometacina,celecoxibe,acido acetilsalicilico,aas'],
  ['Dipirona', 'dipirona,metamizol,novalgina'],
  ['Opioides', 'opioide,morfina,codeina,tramadol,oxicodona,metadona,fentanila,fentanil,buprenorfina,tapentadol'],
  ['Benzodiazepínicos', 'benzodiazepinico,diazepam,clonazepam,alprazolam,lorazepam,midazolam,bromazepam'],
  ['Antidepressivos ISRS', 'isrs,fluoxetina,sertralina,paroxetina,citalopram,escitalopram,fluvoxamina'],
  ['Antifúngicos azólicos', 'azolico,fluconazol,itraconazol,voriconazol,posaconazol,cetoconazol'],
  ['Anticoagulantes', 'anticoagulante,varfarina,heparina,enoxaparina,rivaroxabana,apixabana,edoxabana,dabigatrana'],
  ['Inibidores da bomba de prótons', 'omeprazol,pantoprazol,esomeprazol,lansoprazol,rabeprazol'],
];
const SUGESTAO_INTERACOES: [string, string, keyof typeof GRAVIDADES, string, string][] = [
  ['metotrexato', 'sulfametoxazol', 'contraindicada', 'Soma do efeito antifolato: risco de pancitopenia grave', 'Trocar o antibiótico'],
  ['metotrexato', 'Anti-inflamatórios (AINE)', 'grave', 'Menor eliminação renal do metotrexato: toxicidade na medula, nos rins e na mucosa', 'Evitar perto da dose; usar outro analgésico'],
  ['metotrexato', 'Inibidores da bomba de prótons', 'moderada', 'Pode atrasar a eliminação do metotrexato em dose alta', 'Suspender antes da dose alta'],
  ['capecitabina', 'varfarina', 'grave', 'INR sobe muito, com sangramento', 'Preferir heparina de baixo peso ou controlar o INR de perto'],
  ['fluorouracil', 'varfarina', 'grave', 'INR sobe, com sangramento', 'Preferir heparina de baixo peso ou controlar o INR de perto'],
  ['capecitabina', 'fenitoina', 'grave', 'Nível de fenitoína sobe', 'Dosar a fenitoína e ajustar'],
  ['Anticoagulantes', 'Anti-inflamatórios (AINE)', 'grave', 'Risco de sangramento, sobretudo digestivo', 'Usar outro analgésico'],
  ['varfarina', 'Antifúngicos azólicos', 'grave', 'INR sobe, com sangramento', 'Controlar o INR e reduzir a dose'],
  ['mercaptopurina', 'alopurinol', 'grave', 'Mielotoxicidade por acúmulo da mercaptopurina', 'Reduzir a dose da mercaptopurina ou evitar'],
  ['azatioprina', 'alopurinol', 'grave', 'Mielotoxicidade por acúmulo da azatioprina', 'Reduzir a dose da azatioprina ou evitar'],
  ['vincristina', 'Antifúngicos azólicos', 'grave', 'Neurotoxicidade e íleo pela vincristina', 'Trocar o antifúngico'],
  ['tamoxifeno', 'paroxetina', 'grave', 'Menor formação do metabólito ativo do tamoxifeno', 'Trocar o antidepressivo'],
  ['tamoxifeno', 'fluoxetina', 'grave', 'Menor formação do metabólito ativo do tamoxifeno', 'Trocar o antidepressivo'],
  ['Opioides', 'Benzodiazepínicos', 'grave', 'Sedação e depressão respiratória', 'Evitar; se necessário, menor dose e vigilância'],
  ['tramadol', 'Antidepressivos ISRS', 'grave', 'Síndrome serotoninérgica e convulsão', 'Trocar o analgésico'],
  ['linezolida', 'Antidepressivos ISRS', 'contraindicada', 'Síndrome serotoninérgica', 'Trocar o antibiótico'],
  ['sinvastatina', 'claritromicina', 'contraindicada', 'Rabdomiólise', 'Suspender a sinvastatina durante o antibiótico'],
  ['ondansetrona', 'haloperidol', 'moderada', 'Soma do prolongamento do QT', 'Avaliar o ECG'],
];

const grupoView = (g: any) => ({ id: g.id, nome: g.name, medicamentos: g.members as string[], situacao: g.status, criado: { por: g.created_by, em: g.created_at },
  validado: g.validated_at ? { por: g.validated_by, em: g.validated_at } : null, inativado: g.inactivated_at ? { por: g.inactivated_by, em: g.inactivated_at, motivo: g.inactive_reason } : null });
const interView = (r: any) => ({ id: r.id, a: r.drug_a, b: r.drug_b, gravidade: r.severity as keyof typeof GRAVIDADES, efeito: r.effect, conduta: r.management, situacao: r.status,
  criado: { por: r.created_by, em: r.created_at }, validado: r.validated_at ? { por: r.validated_by, em: r.validated_at } : null,
  inativado: r.inactivated_at ? { por: r.inactivated_by, em: r.inactivated_at, motivo: r.inactive_reason } : null });

export async function painel(db: Db) {
  const { rows: gs } = await db.query(`SELECT * FROM drug_groups ORDER BY status = 'inativa', lower(name) LIMIT 300`);
  const { rows: is } = await db.query(`SELECT * FROM drug_interactions ORDER BY status = 'inativa', lower(drug_a), lower(drug_b) LIMIT 1000`);
  const { rows: js } = await db.query(
    `SELECT o.*, p.name AS paciente, p.medical_record AS prontuario FROM prescription_overrides o JOIN patients p ON p.id = o.patient_id
      WHERE o.created_at > now() - interval '30 days' ORDER BY o.created_at DESC LIMIT 200`);
  const conta = (l: any[], s: string) => l.filter((x) => x.status === s).length;
  return {
    resumo: { interacoes_validadas: conta(is, 'validada'), interacoes_em_revisao: conta(is, 'em_revisao'), grupos_validados: conta(gs, 'validada'), grupos_em_revisao: conta(gs, 'em_revisao'), justificativas_30d: js.length },
    grupos: gs.map(grupoView), interacoes: is.map(interView),
    justificativas: js.map((o: any) => ({ id: o.id, em: o.created_at, por: o.created_by, origem: o.origin, origem_nome: ORIGENS[o.origin as Origem], paciente: o.paciente, prontuario: o.prontuario,
      alertas: (o.alerts as { texto: string }[]).map((a) => a.texto), justificativa: o.justification })),
  };
}

export async function criarGrupo(db: Db, ctx: Ctx, b: z.infer<typeof grupoSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM drug_groups WHERE lower(name) = lower($1) AND status <> 'inativa'`, [b.nome]);
  if (dup) throw new AppError(409, 'GRUPO_JA_EXISTE', `O grupo ${b.nome} já está cadastrado`);
  const membros = [...new Map(b.medicamentos.map((m) => [limpo(m), m] as const)).values()];
  const { rows: [g] } = await db.query(`INSERT INTO drug_groups (tenant_id, name, members, created_by) VALUES ($1,$2,$3,$4) RETURNING *`, [ctx.tenantId, b.nome, membros, ator(ctx)]);
  await audit(db, ctx, { entity: 'drug_group', entityId: g.id, action: 'cadastro', diff: b });
  return grupoView(g);
}
export async function criarInteracao(db: Db, ctx: Ctx, b: z.infer<typeof interacaoSchema>) {
  if (limpo(b.a) === limpo(b.b)) throw new AppError(422, 'MESMO_MEDICAMENTO', 'Informe dois medicamentos diferentes');
  const { rows: [dup] } = await db.query(`SELECT id FROM drug_interactions WHERE status <> 'inativa'
      AND ((lower(drug_a) = lower($1) AND lower(drug_b) = lower($2)) OR (lower(drug_a) = lower($2) AND lower(drug_b) = lower($1)))`, [b.a, b.b]);
  if (dup) throw new AppError(409, 'INTERACAO_JA_EXISTE', `A interação ${b.a} × ${b.b} já está cadastrada`);
  const { rows: [r] } = await db.query(`INSERT INTO drug_interactions (tenant_id, drug_a, drug_b, severity, effect, management, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [ctx.tenantId, b.a, b.b, b.gravidade, b.efeito, b.conduta ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'drug_interaction', entityId: r.id, action: 'cadastro', diff: b });
  return interView(r);
}
/** Inclui o ponto de partida, tudo em revisão; o que já existe fica como está. */
export async function carregarSugestoes(db: Db, ctx: Ctx) {
  let grupos = 0, interacoes = 0;
  for (const [nome, m] of SUGESTAO_GRUPOS)
    grupos += (await db.query(`INSERT INTO drug_groups (tenant_id, name, members, created_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [ctx.tenantId, nome, m.split(','), ator(ctx)])).rowCount ?? 0;
  for (const [a, b, g, e, c] of SUGESTAO_INTERACOES)
    interacoes += (await db.query(`INSERT INTO drug_interactions (tenant_id, drug_a, drug_b, severity, effect, management, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      [ctx.tenantId, a, b, g, e, c, ator(ctx)])).rowCount ?? 0;
  await audit(db, ctx, { entity: 'drug_interaction', entityId: ctx.tenantId, action: 'sugestoes', diff: { grupos, interacoes } });
  return { grupos, interacoes };
}

const TIPOS = { grupo: { tabela: 'drug_groups', entidade: 'drug_group', nome: 'Grupo', view: grupoView }, interacao: { tabela: 'drug_interactions', entidade: 'drug_interaction', nome: 'Interação', view: interView } } as const;
export type TipoRegra = keyof typeof TIPOS;
async function regra(db: Db, tipo: TipoRegra, id: string) {
  const { rows: [r] } = await db.query(`SELECT * FROM ${TIPOS[tipo].tabela} WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound(TIPOS[tipo].nome);
  if (r.status === 'inativa') throw new AppError(409, 'REGRA_INATIVA', 'A regra está inativa: cadastre outra');
  return r;
}
export async function validar(db: Db, ctx: Ctx, tipo: TipoRegra, id: string) {
  const r = await regra(db, tipo, id);
  if (r.status === 'validada') throw new AppError(409, 'REGRA_VALIDADA', 'A regra já foi validada');
  const { rows: [x] } = await db.query(`UPDATE ${TIPOS[tipo].tabela} SET status = 'validada', validated_by = $2, validated_at = now() WHERE id = $1 RETURNING *`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: TIPOS[tipo].entidade, entityId: id, action: 'validacao', oldStatus: r.status, newStatus: 'validada' });
  return TIPOS[tipo].view(x);
}
export async function inativar(db: Db, ctx: Ctx, tipo: TipoRegra, id: string, b: z.infer<typeof inativarSchema>) {
  const r = await regra(db, tipo, id);
  const { rows: [x] } = await db.query(`UPDATE ${TIPOS[tipo].tabela} SET status = 'inativa', inactivated_by = $2, inactivated_at = now(), inactive_reason = $3 WHERE id = $1 RETURNING *`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: TIPOS[tipo].entidade, entityId: id, action: 'inativacao', reason: b.motivo, oldStatus: r.status, newStatus: 'inativa' });
  return TIPOS[tipo].view(x);
}
