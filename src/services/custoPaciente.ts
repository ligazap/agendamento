/**
 * Custo do tratamento por paciente (ADR-722): quanto cada tratamento custou ao hospital e quanto rendeu.
 *  - Custo de cada atendimento realizado = material baixado do estoque para ele × custo médio de compra + custo indireto do centro
 *    por atendimento na competência (custos por absorção, ADR-036). Soma a quimioterapia oral entregue, que não tem atendimento.
 *  - Receita = conta prevista mais coparticipação, menos a glosa perdida; recebido e a receber à parte, como na margem por
 *    convênio (ADR-074). Resultado = receita − custo. "No caixa" = recebido − custo.
 *  - Agrupado por tratamento: protocolo de quimioterapia, radioterapia, cirurgia, exames, consultas.
 * Só leitura. O que distorce o número (atendimento sem conta, sem centro, item sem preço, conta a pagar sem rateio) vem junto.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { custoMedio, listarCentros, relatorio } from './custos.js';
import { partesDoFaturado } from './glosas.js';

export const MAX_COMPETENCIAS = 12;
const comp = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use AAAA-MM');
const periodo = { de: comp.optional(), ate: comp.optional() };
export const painelSchema = z.object({ ...periodo, convenio_id: z.union([z.string().uuid(), z.literal('particular')]).optional(), ordem: z.enum(['custo', 'prejuizo']).default('custo'), busca: z.string().trim().max(80).optional() });
export const pacienteSchema = z.object({ ...periodo, prontuario: z.string().trim().min(1).max(40) });

const r2 = (x: number) => Math.round(x * 100) / 100;
const mais = (c: string, n: number) => { const [a, m] = c.split('-').map(Number); return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7); };
type Soma = { atendimentos: number; material: number; indireto: number; receita_prevista: number; glosa_perdida: number; recebido: number; a_receber: number };
const zero = (): Soma => ({ atendimentos: 0, material: 0, indireto: 0, receita_prevista: 0, glosa_perdida: 0, recebido: 0, a_receber: 0 });
const somar = (s: Soma, x: Soma) => { for (const k of Object.keys(s) as (keyof Soma)[]) s[k] += x[k]; };
const fechar = (s: Soma) => {
  const custo = s.material + s.indireto, receita = s.receita_prevista - s.glosa_perdida;
  return { atendimentos: s.atendimentos, material: r2(s.material), indireto: r2(s.indireto), custo: r2(custo), receita_prevista: r2(s.receita_prevista), glosa_perdida: r2(s.glosa_perdida), receita: r2(receita), recebido: r2(s.recebido), a_receber: r2(s.a_receber),
    resultado: r2(receita - custo), no_caixa: r2(s.recebido - custo), margem_pct: receita > 0 ? Math.round(((receita - custo) / receita) * 1000) / 10 : null };
};
type Linha = Soma & { paciente_id: string; paciente: string; prontuario: string; grupo: string; dia: string; descricao: string; convenio: string | null; status_conta: string | null; sem_conta: boolean; sem_centro: boolean };

function grupo(r: any): string {
  if (r.radio) return 'Radioterapia';
  if (r.protocolo_nome) return `Quimioterapia: ${r.protocolo_nome}`;
  return { cirurgia: `Cirurgia: ${r.procedimento}`, exame: 'Exames', consulta: 'Consultas', medicacao: 'Outras medicações' }[r.type as string] ?? 'Outros';
}

async function levantar(db: Db, ctx: Ctx, q: { de?: string; ate?: string; convenio_id?: string }, patientId: string | null) {
  const corrente = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone }).slice(0, 7);
  const ate = q.ate ?? mais(corrente, -1), de = q.de ?? mais(ate, -5);
  if (ate < de) throw new AppError(400, 'PERIODO_INVALIDO', 'O mês final é antes do inicial');
  const comps: string[] = [];
  for (let c = de; c <= ate; c = mais(c, 1)) { comps.push(c); if (comps.length > MAX_COMPETENCIAS) throw new AppError(400, 'PERIODO_LONGO', `No máximo ${MAX_COMPETENCIAS} meses`); }
  const preco = await custoMedio(db), sala = new Map<string, string>();
  for (const c of (await listarCentros(db)).centros.filter((x) => x.ativo)) for (const s of c.salas) sala.set(s, c.id);
  const indireto = new Map<string, number>(), semRateio = { contas: 0, valor: 0 };
  for (const c of comps) {
    const r = await relatorio(db, ctx, { competencia: c });
    for (const x of r.centros) indireto.set(`${c}|${x.id}`, x.custo_indireto_por_atendimento ?? 0);
    semRateio.contas += r.pendencias.contas_sem_rateio; semRateio.valor += r.pendencias.valor_sem_rateio;
  }
  const ps = [`${de}-01`, `${mais(ate, 1)}-01`, ctx.timezone, q.convenio_id ?? null, patientId];
  const FILTRO = `a.status = 'realizado' AND (a.start_at AT TIME ZONE $3)::date >= $1::date AND (a.start_at AT TIME ZONE $3)::date < $2::date AND ($5::uuid IS NULL OR a.patient_id = $5)`;
  const CONV = `CASE WHEN i.kind IN ('convenio','sus') THEN i.id::text ELSE 'particular' END`;
  const { rows: ats } = await db.query(
    `SELECT a.id, a.patient_id, p.name AS paciente, p.medical_record, a.type::text AS type, a.radiotherapy_course_id IS NOT NULL AS radio, tp.name AS protocolo_nome, pr.name AS procedimento, a.cycle_number, a.fraction_number, r.kind::text AS sala,
            (a.start_at AT TIME ZONE $3)::date::text AS dia, f.id IS NULL AS sem_conta, f.status::text AS conta, CASE WHEN f.id IS NULL THEN NULL WHEN i.kind IN ('convenio','sus') THEN i.name ELSE 'Particular' END AS convenio, ${CONV} AS conv,
            coalesce(f.copay_amount, 0)::float AS copart, x.faturado::float, x.pago::float, x.glosa_retida::float, x.em_disputa::float
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms r ON r.id = a.room_id LEFT JOIN therapy_protocols tp ON tp.id = a.therapy_protocol_id
       LEFT JOIN financial_records f ON f.appointment_id = a.id AND f.status NOT IN ('cancelado','negado') LEFT JOIN insurers i ON i.id = f.insurer_id
       LEFT JOIN LATERAL (SELECT ${partesDoFaturado('f')}) x ON f.id IS NOT NULL
      WHERE ${FILTRO} AND ($4::text IS NULL OR (f.id IS NOT NULL AND ${CONV} = $4)) ORDER BY a.start_at`, ps);
  const { rows: mats } = await db.query(
    `SELECT m.appointment_id AS id, m.inventory_item_id AS item, i.name, sum(m.quantity)::float AS qtd FROM inventory_movements m JOIN inventory_items i ON i.id = m.inventory_item_id
      WHERE m.type = 'baixa' AND m.appointment_id IN (SELECT a.id FROM appointments a WHERE ${FILTRO}) AND $4::text IS NOT DISTINCT FROM $4::text GROUP BY 1, 2, 3`, ps);
  // comprimidos levados para casa: não têm atendimento, nem conta aqui
  const { rows: orais } = q.convenio_id ? { rows: [] as any[] } : await db.query(
    `SELECT t.patient_id, p.name AS paciente, p.medical_record, d.dispensed_on::text AS dia, d.cycle, d.quantity::float AS qtd, t.drug, t.inventory_item_id AS item FROM oral_chemo_dispensings d JOIN oral_chemo_treatments t ON t.id = d.treatment_id JOIN patients p ON p.id = t.patient_id
      WHERE d.dispensed_on >= $1::date AND d.dispensed_on < $2::date AND ($3::uuid IS NULL OR t.patient_id = $3) ORDER BY d.dispensed_on`, [ps[0], ps[1], patientId]);
  const semPreco = new Set<string>(), material = new Map<string, number>(), valem = new Set(ats.map((a: any) => a.id));
  for (const m of mats) { if (!valem.has(m.id)) continue; const p = preco.get(m.item); if (p === undefined) semPreco.add(m.name); else material.set(m.id, (material.get(m.id) ?? 0) + m.qtd * p); }
  const linhas: Linha[] = ats.map((a: any) => {
    const centro = sala.get(a.sala), tem = !a.sem_conta, part = a.conv === 'particular';
    return { paciente_id: a.patient_id, paciente: a.paciente, prontuario: a.medical_record, grupo: grupo(a), dia: a.dia, convenio: a.convenio, status_conta: a.conta, sem_conta: a.sem_conta, sem_centro: !centro,
      descricao: a.procedimento + (a.radio && a.fraction_number ? `, fração ${a.fraction_number}` : a.cycle_number ? `, ciclo ${a.cycle_number}` : ''), atendimentos: 1, material: material.get(a.id) ?? 0, indireto: centro ? indireto.get(`${a.dia.slice(0, 7)}|${centro}`) ?? 0 : 0,
      receita_prevista: tem ? a.faturado + a.copart : 0, glosa_perdida: tem ? Math.max(0, a.glosa_retida - a.em_disputa) : 0, recebido: !tem ? 0 : part ? (a.conta === 'particular_pago' ? a.faturado : 0) : a.pago,
      a_receber: !tem ? 0 : part ? (a.conta === 'particular_pago' ? 0 : a.faturado) : Math.max(0, a.faturado - a.pago - Math.max(0, a.glosa_retida - a.em_disputa)) };
  });
  for (const o of orais) {
    const p = o.item ? preco.get(o.item) : undefined; if (p === undefined) semPreco.add(o.drug);
    linhas.push({ ...zero(), paciente_id: o.patient_id, paciente: o.paciente, prontuario: o.medical_record, grupo: 'Quimioterapia oral', dia: o.dia, descricao: `${o.drug}, ciclo ${o.cycle}: ${o.qtd} comprimidos`, material: o.qtd * (p ?? 0), convenio: null, status_conta: null, sem_conta: false, sem_centro: false });
  }
  return { linhas, periodo: { de, ate, meses: comps.length, mes_aberto: ate >= corrente },
    pendencias: { sem_conta: linhas.filter((l) => l.sem_conta).length, sem_centro: linhas.filter((l) => l.sem_centro).length, itens_sem_preco: [...semPreco].sort(), contas_sem_rateio: semRateio.contas, valor_sem_rateio: r2(semRateio.valor) } };
}
function agrupar<T>(linhas: Linha[], chave: (l: Linha) => string, dados: (l: Linha) => T) {
  const g = new Map<string, { d: T; s: Soma; ls: Linha[] }>();
  for (const l of linhas) { const k = chave(l), x = g.get(k) ?? { d: dados(l), s: zero(), ls: [] }; g.set(k, x); somar(x.s, l); x.ls.push(l); }
  return [...g.values()];
}
const total = (ls: Linha[]) => { const s = zero(); for (const l of ls) somar(s, l); return fechar(s); };

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>, limite = 200) {
  const { linhas, periodo: p, pendencias } = await levantar(db, ctx, q, null);
  let pacientes = agrupar(linhas, (l) => l.paciente_id, (l) => ({ nome: l.paciente, prontuario: l.prontuario })).map((g) => ({ paciente: g.d, tratamentos: [...new Set(g.ls.map((l) => l.grupo))], convenios: [...new Set(g.ls.map((l) => l.convenio).filter(Boolean))] as string[], ...fechar(g.s) }));
  const todos = pacientes.length, prejuizo = pacientes.filter((x) => x.resultado < 0).length;
  if (q.busca) {
    const dig = q.busca.replace(/\D/g, ''), { rows } = await db.query(`SELECT medical_record FROM patients WHERE name ILIKE '%' || $1 || '%' OR upper(medical_record) = upper($1) OR (length($2) = 11 AND cpf = $2)`, [q.busca, dig]), sim = new Set(rows.map((r: any) => r.medical_record));
    pacientes = pacientes.filter((x) => sim.has(x.paciente.prontuario));
  }
  pacientes.sort((a, b) => (q.ordem === 'custo' ? b.custo - a.custo : a.resultado - b.resultado));
  const t = total(linhas);
  return { periodo: p, total: { pacientes: todos, com_prejuizo: prejuizo, custo_medio: todos ? r2(t.custo / todos) : 0, ...t }, pacientes: pacientes.slice(0, limite), encontrados: pacientes.length,
    por_tratamento: agrupar(linhas, (l) => l.grupo, (l) => l.grupo).map((g) => { const n = new Set(g.ls.map((l) => l.paciente_id)).size, f = fechar(g.s); return { nome: g.d, pacientes: n, custo_por_paciente: r2(f.custo / n), receita_por_paciente: r2(f.receita / n), ...f }; }).sort((a, b) => b.custo - a.custo), pendencias };
}
export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [pt] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE upper(medical_record) = upper($1)`, [q.prontuario]); if (!pt) throw notFound('Paciente');
  const { linhas, periodo: p, pendencias } = await levantar(db, ctx, q, pt.id);
  await audit(db, ctx, { entity: 'patient', entityId: pt.id, action: 'consulta_custo', diff: { de: p.de, ate: p.ate } });
  return { paciente: { nome: pt.name as string, prontuario: pt.medical_record as string }, periodo: p, total: total(linhas), pendencias,
    tratamentos: agrupar(linhas, (l) => l.grupo, (l) => l.grupo).map((g) => ({ nome: g.d, inicio: g.ls[0].dia, fim: g.ls.at(-1)!.dia, ...fechar(g.s),
      itens: g.ls.slice(0, 200).map((l) => ({ dia: l.dia, descricao: l.descricao, convenio: l.convenio, sem_conta: l.sem_conta, sem_centro: l.sem_centro, ...fechar(l) })) })).sort((a, b) => b.custo - a.custo) };
}
