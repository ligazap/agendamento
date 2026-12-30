/**
 * Quimioterapia oral (ADR-676).
 *  - Tratamento: medicamento, mg do comprimido, comprimidos por dose, doses por dia, dias de uso, duração do ciclo e
 *    ciclos previstos. O esquema não muda: ajuste de dose encerra este e abre outro. Alergia, interação e repetição são
 *    conferidas na prescrição (ADR-675); com protocolo, exige o consentimento assinado (ADR-122).
 *  - Entrega por ciclo (farmácia), do dia: só com a contagem do ciclo anterior feita, no máximo 7 dias antes do ciclo,
 *    sem avaliação médica pendente e com lote que não vence durante o uso. Com item de estoque, baixa do lote.
 *  - Contagem na volta: adesão = (entregues − devolvidos) ÷ previstos até o dia. Abaixo de 80% ou acima de 105% exige o
 *    motivo. Não trouxe a sobra: fica sem adesão, com o motivo. A sobra é resíduo quimioterápico: não volta ao estoque.
 *  - Ligações: dias 3 e 10 no 1º ciclo e dia 10 nos outros. Sintoma grau 3 ou mais abre avaliação médica, que trava a
 *    próxima entrega até o médico decidir manter ou suspender.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { exigirLoteLivre } from './recolhimentoLote.js';
import { unidadeDaOperacao } from './unidades.js';
import { hojeEm } from './dia.js';
import { EVENTOS } from './toxicidade.js';
import { exigirParaPrescrever as exigirConsentimento } from './consentimentoQuimio.js';
import * as seg from './segurancaPrescricao.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const addD = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const entre = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86_400_000);
const br = (d: string) => d.split('-').reverse().join('/');
export const ADESAO_MIN = 80;
export const ADESAO_MAX = 105;
export const ANTECEDENCIA_DIAS = 7;
export const GRAU_AVALIACAO = 3;
const diasDasLigacoes = (ciclo: number) => (ciclo === 1 ? [3, 10] : [10]);

const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const criarSchema = z.object({
  prontuario: z.string().trim().min(1).max(40), medico_id: z.string().uuid(), protocolo_id: z.string().uuid().optional(), item_estoque_id: z.string().uuid().optional(),
  medicamento: z.string().trim().min(3).max(120), comprimido_mg: z.number().positive().max(5000), comprimidos_por_dose: z.number().int().min(1).max(20), doses_por_dia: z.number().int().min(1).max(4),
  dias_uso: z.number().int().min(1).max(84), dias_ciclo: z.number().int().min(1).max(84), ciclos: z.number().int().min(1).max(60),
  orientacoes: z.string().trim().min(3).max(500).optional(), justificativa_alerta: seg.justificativaCampo,
}).strict().refine((b) => b.dias_ciclo >= b.dias_uso, { message: 'O ciclo não pode ser menor que os dias de uso', path: ['dias_ciclo'] });
export const entregaSchema = z.object({
  inicio: data.optional(), quantidade: z.number().int().min(1).max(7000).optional(), lote: z.string().trim().min(1).max(60), validade: data.optional(),
  recebido_por: z.string().trim().min(3).max(120), orientado: z.literal(true, { message: 'Confirme que o paciente foi orientado' }), observacao: z.string().trim().min(3).max(300).optional(),
}).strict();
export const contagemSchema = z.object({ trouxe: z.boolean(), devolvidos: z.number().int().min(0).max(7000).optional(), motivo: z.string().trim().min(3).max(300).optional() }).strict()
  .refine((b) => b.trouxe === (b.devolvidos !== undefined), { message: 'Informe quantos comprimidos voltaram (0 se nenhum), ou que o paciente não trouxe', path: ['devolvidos'] });
const eventos = Object.keys(EVENTOS) as [keyof typeof EVENTOS, ...(keyof typeof EVENTOS)[]];
export const ligacaoSchema = z.object({ atendeu: z.boolean(), doses_esquecidas: z.number().int().min(0).max(400).optional(),
  sintomas: z.array(z.object({ evento: z.enum(eventos), grau: z.number().int().min(1).max(4) }).strict()).max(20).default([]), observacao: z.string().trim().min(3).max(1000).optional() }).strict()
  .refine((b) => !b.atendeu || b.doses_esquecidas !== undefined, { message: 'Informe as doses esquecidas (0 se nenhuma)', path: ['doses_esquecidas'] })
  .refine((b) => !b.sintomas.some((s) => s.evento === 'outro') || !!b.observacao, { message: 'Descreva o sintoma "outro" na observação', path: ['observacao'] });
export const avaliacaoSchema = z.object({ medico_id: z.string().uuid(), decisao: z.enum(['manter', 'suspender']), nota: z.string().trim().min(5).max(500) }).strict();
export const situacaoSchema = z.object({ acao: z.enum(['suspender', 'retomar', 'encerrar']), motivo: z.string().trim().min(3).max(300), justificativa_alerta: seg.justificativaCampo }).strict();
export const listaSchema = z.object({ situacao: z.enum(['abertos', 'encerrado', 'todos']).default('abertos'), busca: z.string().trim().max(40).optional() }).strict();

// ---------------------------------------------------------------- leitura

const SQL = `SELECT t.*, p.name AS paciente, p.medical_record AS prontuario, p.phone_whatsapp AS telefone, m.name AS medico, tp.code AS protocolo
  FROM oral_chemo_treatments t JOIN patients p ON p.id = t.patient_id JOIN professionals m ON m.id = t.prescriber_id LEFT JOIN therapy_protocols tp ON tp.id = t.protocol_id`;

const classe = (a: number) => (a < ADESAO_MIN ? 'baixa' : a > ADESAO_MAX ? 'excesso' : 'adequada');
const ligView = (l: any, hoje: string) => ({ id: l.id as string, entrega_id: l.dispensing_id as string, prevista: l.due_on as string, atrasada: !l.done_at && l.due_on < hoje, tentativas: l.attempts as number,
  feita: l.done_at ? { em: l.done_at, por: l.done_by } : null, doses_esquecidas: l.missed_doses as number | null, observacao: l.notes as string | null,
  sintomas: (l.symptoms as { evento: keyof typeof EVENTOS; grau: number }[]).map((s) => ({ ...s, nome: EVENTOS[s.evento] })), avaliacao: l.review as 'nao' | 'pendente' | 'feita',
  avaliada: l.reviewed_at ? { em: l.reviewed_at, por: l.reviewed_by, decisao: l.review_decision, nota: l.review_note } : null });

/** Monta os tratamentos com entregas, ligações e o próximo passo: três consultas, qualquer que seja a quantidade. */
async function montar(db: Db, ctx: Ctx, linhas: any[]) {
  if (!linhas.length) return [];
  const hoje = hojeEm(ctx.timezone);
  const { rows: ds } = await db.query(`SELECT * FROM oral_chemo_dispensings WHERE treatment_id = ANY($1) ORDER BY cycle`, [linhas.map((t) => t.id)]);
  const { rows: ls } = await db.query(`SELECT l.*, d.treatment_id FROM oral_chemo_calls l JOIN oral_chemo_dispensings d ON d.id = l.dispensing_id WHERE d.treatment_id = ANY($1) ORDER BY l.due_on`, [linhas.map((t) => t.id)]);
  return linhas.map((t) => {
    const entregas = ds.filter((d: any) => d.treatment_id === t.id), ultima = entregas.at(-1);
    const ligacoes = ls.filter((l: any) => l.treatment_id === t.id).map((l: any) => ligView(l, hoje));
    const pendente = ligacoes.find((l) => l.avaliacao === 'pendente');
    const proximoCiclo = (ultima?.cycle ?? 0) + 1, dataProximo = ultima ? addD(ultima.starts_on, t.cycle_days) : null;
    const passo = t.status !== 'ativo' ? null : pendente ? 'avaliar' : ultima && !ultima.counted_on ? 'contar' : proximoCiclo > t.planned_cycles ? null : 'entregar';
    const contadas = entregas.filter((d: any) => d.adherence_pct !== null).map((d: any) => Number(d.adherence_pct));
    return {
      id: t.id as string, codigo: t.code as string, situacao: t.status as 'ativo' | 'suspenso' | 'encerrado', motivo_situacao: t.status_reason as string | null,
      paciente: { id: t.patient_id as string, nome: t.paciente as string, prontuario: t.prontuario as string | null, telefone: t.telefone as string | null }, medico: t.medico as string, protocolo: t.protocolo as string | null,
      medicamento: t.drug as string, comprimido_mg: Number(t.tablet_mg), comprimidos_por_dose: t.units_per_dose as number, doses_por_dia: t.doses_per_day as number, dose_dia_mg: Number(t.tablet_mg) * t.units_per_dose * t.doses_per_day,
      dias_uso: t.days_on as number, dias_ciclo: t.cycle_days as number, ciclos: t.planned_cycles as number, orientacoes: t.instructions as string | null, comprimidos_ciclo: t.units_per_dose * t.doses_per_day * t.days_on,
      item_estoque_id: t.inventory_item_id as string | null, criado: { por: t.created_by, em: t.created_at },
      proximo: passo && { passo, ciclo: passo === 'entregar' ? proximoCiclo : ultima?.cycle ?? 1, a_partir_de: dataProximo && passo === 'entregar' ? addD(dataProximo, -ANTECEDENCIA_DIAS) : null,
        previsto: dataProximo, atrasado: passo !== 'avaliar' && !!dataProximo && dataProximo < hoje },
      adesao_media: contadas.length ? Math.round(contadas.reduce((a: number, b: number) => a + b, 0) / contadas.length) : null,
      entregas: entregas.map((d: any) => ({ id: d.id as string, ciclo: d.cycle as number, em: d.dispensed_on as string, inicio: d.starts_on as string, quantidade: d.quantity as number, lote: d.lot as string, validade: d.expires_on as string,
        recebido_por: d.received_by as string, observacao: d.notes as string | null, por: d.dispensed_by as string,
        contagem: d.counted_on ? { em: d.counted_on as string, trouxe: d.brought as boolean, devolvidos: d.returned_qty as number | null, previstos: d.expected_qty as number | null,
          adesao_pct: d.adherence_pct === null ? null : Number(d.adherence_pct), classe: d.adherence_pct === null ? null : classe(Number(d.adherence_pct)), motivo: d.count_reason as string | null, por: d.counted_by as string } : null })),
      ligacoes,
    };
  });
}

export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows } = await db.query(`${SQL} WHERE t.id = $1`, [id]);
  if (!rows[0]) throw notFound('Tratamento');
  return (await montar(db, ctx, rows))[0];
}
export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = hojeEm(ctx.timezone);
  const { rows } = await db.query(
    `${SQL} WHERE ($1 = 'todos' OR ($1 = 'abertos' AND t.status <> 'encerrado') OR t.status = $1)
        AND ($2::text IS NULL OR upper(p.medical_record) = upper($2) OR upper(t.code) = upper($2) OR t.drug ILIKE '%' || $2 || '%' OR p.name ILIKE '%' || $2 || '%' OR EXISTS (SELECT 1 FROM patients cp WHERE cp.id = t.patient_id AND cp.cpf = nullif(regexp_replace($2, '\\D', '', 'g'), '')))
      ORDER BY t.created_at DESC LIMIT 200`, [q.situacao, q.busca || null]);
  const itens = await montar(db, ctx, rows);
  const abertos = itens.filter((i) => i.situacao !== 'encerrado');
  const ligacoes = abertos.flatMap((i) => i.ligacoes.filter((l) => !l.feita && l.prevista <= hoje).map((l) => ({ ...l, tratamento_id: i.id, medicamento: i.medicamento, paciente: i.paciente })));
  const { rows: [ind] } = await db.query(
    `SELECT count(*)::int AS contagens, round(avg(adherence_pct))::int AS media, count(*) FILTER (WHERE adherence_pct < ${ADESAO_MIN})::int AS baixas
       FROM oral_chemo_dispensings WHERE adherence_pct IS NOT NULL AND counted_on > $1::date - 90`, [hoje]);
  const ordem = (i: (typeof itens)[number]) => (i.proximo?.passo === 'avaliar' ? 0 : i.proximo?.atrasado ? 1 : i.situacao === 'ativo' ? 2 : 3);
  return { faixa_adesao: [ADESAO_MIN, ADESAO_MAX], eventos: EVENTOS,
    resumo: { ativos: abertos.filter((i) => i.situacao === 'ativo').length, avaliacao_pendente: abertos.filter((i) => i.ligacoes.some((l) => l.avaliacao === 'pendente')).length,
      ligacoes_hoje: ligacoes.length, atrasados: abertos.filter((i) => i.proximo?.atrasado).length, adesao_media_90d: ind.media as number | null, adesao_baixa_90d: ind.baixas as number, contagens_90d: ind.contagens as number },
    ligacoes: ligacoes.sort((a, b) => a.prevista.localeCompare(b.prevista)), itens: itens.sort((a, b) => ordem(a) - ordem(b)) };
}

// ---------------------------------------------------------------- escrita

async function medicoAtivo(db: Db, id: string) {
  const { rows: [m] } = await db.query(`SELECT name FROM professionals WHERE id = $1 AND kind = 'medico' AND active`, [id]);
  if (!m) throw new AppError(422, 'PRESCRITOR_INVALIDO', 'Informe um médico ativo');
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw notFound('Paciente');
  await medicoAtivo(db, b.medico_id);
  if (b.protocolo_id) {
    const { rows: [tp] } = await db.query(`SELECT code FROM therapy_protocols WHERE id = $1`, [b.protocolo_id]);
    if (!tp) throw notFound('Protocolo');
    await exigirConsentimento(db, p.id, b.protocolo_id, tp.code);
  }
  if (b.item_estoque_id && !(await db.query(`SELECT 1 FROM inventory_items WHERE id = $1 AND active`, [b.item_estoque_id])).rowCount) throw notFound('Item de estoque');
  const conf = await seg.exigir(db, ctx, p.id, 'quimio_oral', [b.medicamento], b.justificativa_alerta);
  const ano = hojeEm(ctx.timezone).slice(0, 4);
  const { rows: [k] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `qo_${ano}`]);
  const { rows: [t] } = await db.query(
    `INSERT INTO oral_chemo_treatments (tenant_id, code, patient_id, prescriber_id, protocol_id, inventory_item_id, drug, tablet_mg, units_per_dose, doses_per_day, days_on, cycle_days, planned_cycles, instructions, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [ctx.tenantId, `QO-${ano}-${String(k.value).padStart(6, '0')}`, p.id, b.medico_id, b.protocolo_id ?? null, b.item_estoque_id ?? null, b.medicamento, b.comprimido_mg, b.comprimidos_por_dose, b.doses_por_dia,
     b.dias_uso, b.dias_ciclo, b.ciclos, b.orientacoes ?? null, ator(ctx)]);
  const { justificativa_alerta: _j, ...diff } = b;
  await audit(db, ctx, { entity: 'oral_chemo', entityId: t.id, action: 'prescricao', diff });
  await seg.registrar(db, ctx, p.id, 'quimio_oral', t.id, conf);
  return { ...await ver(db, ctx, t.id), alertas: conf.alertas.map((a) => a.texto) };
}

const travar = async (db: Db, id: string) => {
  const { rows: [t] } = await db.query(`SELECT * FROM oral_chemo_treatments WHERE id = $1 FOR UPDATE`, [id]);
  if (!t) throw notFound('Tratamento');
  return t;
};

export async function entregar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof entregaSchema>) {
  const t = await travar(db, id), hoje = hojeEm(ctx.timezone);
  if (t.status !== 'ativo') throw new AppError(422, 'TRATAMENTO_NAO_ATIVO', `Tratamento ${t.status}${t.status_reason ? `: ${t.status_reason}` : ''}`);
  const { rows: [ult] } = await db.query(`SELECT * FROM oral_chemo_dispensings WHERE treatment_id = $1 ORDER BY cycle DESC LIMIT 1`, [id]);
  const { rows: [pend] } = await db.query(`SELECT 1 FROM oral_chemo_calls l JOIN oral_chemo_dispensings d ON d.id = l.dispensing_id WHERE d.treatment_id = $1 AND l.review = 'pendente' LIMIT 1`, [id]);
  if (pend) throw new AppError(422, 'AVALIACAO_PENDENTE', 'Há sintoma grave aguardando avaliação médica: registre a decisão antes da entrega');
  if (ult && !ult.counted_on) throw new AppError(422, 'CONTAGEM_PENDENTE', `Conte os comprimidos devolvidos do ciclo ${ult.cycle} antes da próxima entrega`);
  const ciclo = (ult?.cycle ?? 0) + 1;
  if (ciclo > t.planned_cycles) throw new AppError(422, 'CICLOS_CONCLUIDOS', `Os ${t.planned_cycles} ciclos previstos já foram entregues`);
  const minimo = ult ? addD(ult.starts_on, t.cycle_days) : hoje;
  if (ult && hoje < addD(minimo, -ANTECEDENCIA_DIAS)) throw new AppError(422, 'ANTES_DO_CICLO', `O ciclo ${ciclo} começa em ${br(minimo)}: a entrega é a partir de ${br(addD(minimo, -ANTECEDENCIA_DIAS))}`);
  const inicio = b.inicio ?? (minimo > hoje ? minimo : hoje);
  if (inicio < minimo || inicio < hoje || entre(hoje, inicio) > 14) throw new AppError(422, 'INICIO_INVALIDO', `O início do ciclo ${ciclo} vai de ${br(minimo > hoje ? minimo : hoje)} a ${br(addD(hoje, 14))}`);
  const completo = t.units_per_dose * t.doses_per_day * t.days_on, qtd = b.quantidade ?? completo;
  if (qtd > completo) throw new AppError(422, 'QUANTIDADE_ACIMA', `O ciclo usa ${completo} comprimidos: não se entrega a mais`);
  if (qtd < completo && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', `Entrega menor que os ${completo} comprimidos do ciclo: informe o motivo`);
  await exigirLoteLivre(db, b.lote, t.drug);   // ADR-724
  // com item de estoque, o lote é o da prateleira: validade dele e baixa na hora
  let validade = b.validade ?? null;
  if (t.inventory_item_id) {
    const un = await unidadeDaOperacao(db);   // sai da farmácia da unidade que entrega (ADR-729)
    const { rows: [l] } = await db.query(`SELECT id, expires_on, quantity FROM inventory_lots WHERE inventory_item_id = $1 AND lower(lot) = lower($2) AND quantity > 0 AND branch_id = $3 ORDER BY expires_on LIMIT 1 FOR UPDATE`, [t.inventory_item_id, b.lote, un.id]);
    if (!l || Number(l.quantity) < qtd) throw new AppError(422, 'LOTE_SEM_SALDO', `O lote ${b.lote} tem ${l ? Number(l.quantity) : 0} comprimidos no estoque; a entrega precisa de ${qtd}`);
    validade = l.expires_on ?? validade;
    await db.query(`UPDATE inventory_lots SET quantity = quantity - $2 WHERE id = $1`, [l.id, qtd]);
    await db.query(`INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, actor, note, lot_id) VALUES ($1,$2,'baixa',$3,$4,$5,$6)`,
      [ctx.tenantId, t.inventory_item_id, qtd, ctx.actorName, `Quimioterapia oral ${t.code}, ciclo ${ciclo}`, l.id]);
  }
  if (!validade) throw new AppError(422, 'VALIDADE_OBRIGATORIA', 'Informe a validade do lote');
  if (validade < addD(inicio, t.days_on - 1)) throw new AppError(422, 'LOTE_VENCE_ANTES', `O lote vence em ${br(validade)}, antes do fim do uso (${br(addD(inicio, t.days_on - 1))})`);
  const { rows: [d] } = await db.query(
    `INSERT INTO oral_chemo_dispensings (tenant_id, treatment_id, cycle, dispensed_on, starts_on, quantity, lot, expires_on, received_by, notes, dispensed_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, id, ciclo, hoje, inicio, qtd, b.lote, validade, b.recebido_por, b.observacao ?? null, ator(ctx)]);
  for (const n of diasDasLigacoes(ciclo)) await db.query(`INSERT INTO oral_chemo_calls (tenant_id, dispensing_id, due_on) VALUES ($1,$2,$3)`, [ctx.tenantId, d.id, addD(inicio, n)]);
  await audit(db, ctx, { entity: 'oral_chemo', entityId: id, action: 'entrega', diff: { ciclo, quantidade: qtd, lote: b.lote, validade, inicio } });
  return ver(db, ctx, id);
}

/** Comprimidos que deveriam ter sido tomados até a contagem (o dia da contagem ainda não terminou). */
export const previstosAte = (inicio: string, dia: string, porDia: number, diasUso: number, entregues: number) => Math.min(entregues, porDia * Math.min(diasUso, Math.max(0, entre(inicio, dia))));

export async function contar(db: Db, ctx: Ctx, entregaId: string, b: z.infer<typeof contagemSchema>) {
  const { rows: [x] } = await db.query(`SELECT treatment_id FROM oral_chemo_dispensings WHERE id = $1`, [entregaId]);
  if (!x) throw notFound('Entrega');
  const t = await travar(db, x.treatment_id);
  const { rows: [d] } = await db.query(`SELECT * FROM oral_chemo_dispensings WHERE id = $1 FOR UPDATE`, [entregaId]);
  if (d.counted_on) throw new AppError(409, 'CONTAGEM_FEITA', 'A contagem deste ciclo já foi feita');
  const hoje = hojeEm(ctx.timezone);
  let previstos: number | null = null, adesao: number | null = null;
  if (b.trouxe) {
    if (b.devolvidos! > d.quantity) throw new AppError(422, 'DEVOLUCAO_ACIMA', `Foram entregues ${d.quantity} comprimidos`);
    previstos = previstosAte(d.starts_on, hoje, t.units_per_dose * t.doses_per_day, t.days_on, d.quantity);
    if (previstos < 1) throw new AppError(422, 'CICLO_NAO_COMECOU', `O uso começa em ${br(d.starts_on)}: conte a partir do dia seguinte`);
    adesao = Math.round(((d.quantity - b.devolvidos!) / previstos) * 1000) / 10;
    if (classe(adesao) !== 'adequada' && !b.motivo)
      throw new AppError(422, 'MOTIVO_OBRIGATORIO', `Adesão de ${String(adesao).replace('.', ',')}% (esperado de ${ADESAO_MIN}% a ${ADESAO_MAX}%): informe o motivo`, { adesao_pct: adesao, previstos });
    adesao = Math.min(adesao, 9999);
  } else if (!b.motivo) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'Informe por que o paciente não trouxe a sobra');
  await db.query(`UPDATE oral_chemo_dispensings SET counted_on = $2, brought = $3, returned_qty = $4, expected_qty = $5, adherence_pct = $6, count_reason = $7, counted_by = $8 WHERE id = $1`,
    [entregaId, hoje, b.trouxe, b.trouxe ? b.devolvidos : null, previstos, adesao, b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'oral_chemo', entityId: t.id, action: 'contagem', reason: b.motivo, diff: { ciclo: d.cycle, devolvidos: b.devolvidos ?? null, previstos, adesao_pct: adesao } });
  if (d.cycle === t.planned_cycles && t.status === 'ativo') await mudar(db, ctx, t, 'encerrado', 'Ciclos previstos concluídos');
  return ver(db, ctx, t.id);
}

async function mudar(db: Db, ctx: Ctx, t: any, novo: 'ativo' | 'suspenso' | 'encerrado', motivo: string) {
  await db.query(`UPDATE oral_chemo_treatments SET status = $2, status_reason = $3, status_by = $4, status_at = now() WHERE id = $1`, [t.id, novo, motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'oral_chemo', entityId: t.id, action: 'situacao', reason: motivo, oldStatus: t.status, newStatus: novo });
}

async function ligacao(db: Db, id: string) {
  const { rows: [x] } = await db.query(`SELECT d.treatment_id FROM oral_chemo_calls l JOIN oral_chemo_dispensings d ON d.id = l.dispensing_id WHERE l.id = $1`, [id]);
  if (!x) throw notFound('Ligação');
  const t = await travar(db, x.treatment_id);
  const { rows: [l] } = await db.query(`SELECT * FROM oral_chemo_calls WHERE id = $1 FOR UPDATE`, [id]);
  return { t, l };
}
export async function ligar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof ligacaoSchema>) {
  const { t, l } = await ligacao(db, id);
  if (l.done_at) throw new AppError(409, 'LIGACAO_FEITA', 'Esta ligação já foi registrada');
  const grave = b.atendeu && b.sintomas.some((s) => s.grau >= GRAU_AVALIACAO || s.evento === 'neutropenia_febril');
  if (b.atendeu)
    await db.query(`UPDATE oral_chemo_calls SET attempts = attempts + 1, last_attempt_at = now(), done_at = now(), done_by = $2, missed_doses = $3, symptoms = $4, notes = $5, review = $6 WHERE id = $1`,
      [id, ator(ctx), b.doses_esquecidas, JSON.stringify(b.sintomas), b.observacao ?? null, grave ? 'pendente' : 'nao']);
  else await db.query(`UPDATE oral_chemo_calls SET attempts = attempts + 1, last_attempt_at = now() WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'oral_chemo', entityId: t.id, action: b.atendeu ? 'ligacao' : 'ligacao_sem_contato', diff: { ligacao: id, doses_esquecidas: b.doses_esquecidas ?? null, sintomas: b.sintomas, avaliacao: grave } });
  return { ...await ver(db, ctx, t.id), avaliacao_aberta: grave };
}
export async function avaliar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof avaliacaoSchema>) {
  const { t, l } = await ligacao(db, id);
  if (l.review !== 'pendente') throw new AppError(409, 'SEM_AVALIACAO_PENDENTE', 'Não há avaliação pendente nesta ligação');
  await medicoAtivo(db, b.medico_id);
  await db.query(`UPDATE oral_chemo_calls SET review = 'feita', reviewer_id = $2, review_decision = $3, review_note = $4, reviewed_by = $5, reviewed_at = now() WHERE id = $1`, [id, b.medico_id, b.decisao, b.nota, ator(ctx)]);
  await audit(db, ctx, { entity: 'oral_chemo', entityId: t.id, action: 'avaliacao_medica', reason: b.nota, diff: { ligacao: id, decisao: b.decisao, medico: b.medico_id } });
  if (b.decisao === 'suspender' && t.status === 'ativo') await mudar(db, ctx, t, 'suspenso', b.nota.slice(0, 300));
  return ver(db, ctx, t.id);
}
export async function situacao(db: Db, ctx: Ctx, id: string, b: z.infer<typeof situacaoSchema>) {
  const t = await travar(db, id);
  if (t.status === 'encerrado') throw new AppError(409, 'TRATAMENTO_ENCERRADO', 'O tratamento já foi encerrado');
  const de = { suspender: 'ativo', retomar: 'suspenso', encerrar: t.status }[b.acao];
  if (t.status !== de) throw new AppError(409, 'TRANSICAO_INVALIDA', `O tratamento está ${t.status}`);
  if (b.acao === 'retomar') {   // confere de novo: o que o paciente usa pode ter mudado na suspensão
    const conf = await seg.exigir(db, ctx, t.patient_id, 'quimio_oral', [t.drug], b.justificativa_alerta);
    await seg.registrar(db, ctx, t.patient_id, 'quimio_oral', id, conf);
  }
  await mudar(db, ctx, t, ({ suspender: 'suspenso', retomar: 'ativo', encerrar: 'encerrado' } as const)[b.acao], b.motivo);
  return ver(db, ctx, id);
}
