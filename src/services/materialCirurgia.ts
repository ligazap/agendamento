/**
 * Material por cirurgia (ADR-737).
 *  - Lista padrão por procedimento; com cirurgião, vale no lugar da geral. Mudar a lista guarda a anterior.
 *  - Antes da cirurgia, a equipe separa pela lista. Depois dela, confere: usado, aberto sem usar e devolvido.
 *  - O estoque já baixa sozinho os itens fixos do procedimento quando a cirurgia é realizada. A conferência acerta só a diferença:
 *    baixa o que foi gasto a mais, devolve ao mesmo lote o que sobrou fechado. Prótese e material especial saem pela descrição cirúrgica.
 *  - A comparação mostra, por lista, o que sempre sobra e o que sempre falta.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';
import { entrada, saida } from './inventory.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { ANALISE_DIAS: 180, MINIMO_CIRURGIAS: 5, CONFERIR_H: 24 } as const;
/** Quimioterápico, contraste, radiofármaco e controlado têm caminho próprio. */
const CATEGORIAS = ['insumo', 'kit', 'medicamento', 'opme'];
const PODE = `i.active AND i.controlled_list IS NULL AND i.category::text IN ('${CATEGORIAS.join("', '")}')`;
const qtd = z.number().min(0).max(9999).refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, 'até 3 casas decimais'), id = z.string().uuid();
const semRepetir = (l: { item_id: string }[]) => new Set(l.map((x) => x.item_id)).size === l.length, texto = (a: number, b: number) => z.string().trim().min(a).max(b);
export const painelSchema = z.object({ dias: z.coerce.number().int().min(1).max(30).default(7) });
export const listaSchema = z.object({ procedimento_id: id, cirurgiao_id: id.optional(), nota: texto(2, 500).optional(), itens: z.array(z.object({ item_id: id, quantidade: qtd.refine((n) => n > 0, 'maior que zero'), so_se_pedir: z.boolean().default(false) }).strict()).min(1).max(150).refine(semRepetir, 'item repetido') }).strict();
export const separarSchema = z.object({ nota: texto(2, 500).optional(), itens: z.array(z.object({ item_id: id, quantidade: qtd }).strict()).min(1).max(200).refine(semRepetir, 'item repetido') }).strict();
export const conferirSchema = z.object({ nota: texto(2, 500).optional(), itens: z.array(z.object({ item_id: id, usado: qtd, perdido: qtd.default(0) }).strict()).min(1).max(200).refine(semRepetir, 'item repetido') }).strict();
export const devolverSchema = z.object({ motivo: texto(3, 300) }).strict();
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const LISTAS = `SELECT l.id, l.procedure_id, l.professional_id, l.note, l.created_by, l.created_at, p.name AS procedimento, m.name AS cirurgiao,
    (SELECT jsonb_agg(jsonb_build_object('item_id', i.id, 'nome', i.name, 'codigo', i.code, 'unidade', i.unit, 'opme', i.category = 'opme', 'quantidade', x.quantity, 'so_se_pedir', x.on_request) ORDER BY x.on_request, i.name) FROM surgery_material_list_items x JOIN inventory_items i ON i.id = x.inventory_item_id WHERE x.list_id = l.id) AS itens
  FROM surgery_material_lists l JOIN procedures p ON p.id = l.procedure_id LEFT JOIN professionals m ON m.id = l.professional_id`;
type ItemLista = { item_id: string; nome: string; codigo: string; unidade: string; opme: boolean; quantidade: number; so_se_pedir: boolean };
const listaView = (l: any) => ({ id: l.id as string, procedimento: { id: l.procedure_id as string, nome: l.procedimento as string }, cirurgiao: l.professional_id ? { id: l.professional_id as string, nome: l.cirurgiao as string } : null, nota: l.note as string | null, itens: l.itens as ItemLista[], por: l.created_by as string, em: l.created_at as Date });

const CIR = `SELECT s.id, s.map_status, a.id AS appointment_id, a.protocol, a.start_at, a.status::text AS status, a.finished_at, a.branch_id, a.procedure_id, a.professional_id, a.patient_id, p.name AS paciente, p.medical_record, pr.name AS procedimento, m.name AS cirurgiao, r.name AS sala,
    k.id AS kit_id, k.created_at AS separado_em, k.created_by AS separado_por, k.note AS kit_nota, k.closed_at, k.closed_by, k.closing_note, k.list_id AS kit_lista,
    (SELECT l.id FROM surgery_material_lists l WHERE l.retired_at IS NULL AND l.procedure_id = a.procedure_id AND (l.professional_id = a.professional_id OR l.professional_id IS NULL) ORDER BY l.professional_id NULLS LAST LIMIT 1) AS lista_id
  FROM surgeries s JOIN appointments a ON a.id = s.appointment_id JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals m ON m.id = a.professional_id LEFT JOIN rooms r ON r.id = a.room_id
  LEFT JOIN surgery_material_kits k ON k.surgery_id = s.id AND k.returned_at IS NULL WHERE in_branch(a.branch_id)`;
const VIVA = `c.status IN ('agendado', 'confirmado', 'em_atendimento')`, CAIU = `c.status IN ('cancelado', 'faltou', 'reagendado')`;
type Situacao = 'sem_lista' | 'separar' | 'separado' | 'conferir' | 'devolver' | 'conferido';
export const SITUACOES: Record<Situacao, string> = { sem_lista: 'Sem lista', separar: 'A separar', separado: 'Separado', conferir: 'A conferir', devolver: 'A devolver', conferido: 'Conferido' };
function cirView(c: any, ctx: Ctx) {
  const caiu = ['cancelado', 'faltou', 'reagendado'].includes(c.status), fez = c.status === 'realizado';
  const s: Situacao = c.closed_at ? 'conferido' : c.kit_id ? (caiu ? 'devolver' : fez ? 'conferir' : 'separado') : c.lista_id ? 'separar' : 'sem_lista', dia = diaIso(new Date(c.start_at), ctx.timezone), amanha = diaIso(new Date(Date.now() + 864e5), ctx.timezone);
  return { id: c.id as string, protocolo: c.protocol as string, inicio: c.start_at as Date, paciente: { nome: c.paciente as string, prontuario: c.medical_record as string }, procedimento: { id: c.procedure_id as string, nome: c.procedimento as string }, cirurgiao: c.professional_id ? { id: c.professional_id as string, nome: c.cirurgiao as string } : null, sala: c.sala as string | null,
    situacao: s, situacao_nome: SITUACOES[s], urgente: (s === 'separar' && dia <= amanha) || s === 'devolver' || (s === 'conferir' && Date.now() - +new Date(c.finished_at ?? c.start_at) > REGRAS.CONFERIR_H * 36e5),
    separado: c.kit_id ? { em: c.separado_em as Date, por: c.separado_por as string, nota: c.kit_nota as string | null } : null, conferido: c.closed_at ? { em: c.closed_at as Date, por: c.closed_by as string, nota: c.closing_note as string | null } : null };
}
const ORDEM: Record<Situacao, number> = { devolver: 0, conferir: 1, separar: 2, sem_lista: 3, separado: 4, conferido: 5 };

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const { rows: cs } = await db.query(`SELECT c.* FROM (${CIR}) c WHERE (${VIVA} AND c.start_at >= now() - interval '1 day' AND (c.start_at AT TIME ZONE $1)::date <= (now() AT TIME ZONE $1)::date + $2::int) OR (c.kit_id IS NOT NULL AND c.closed_at IS NULL) OR c.closed_at > now() - interval '7 days' ORDER BY c.start_at LIMIT 500`, [ctx.timezone, q.dias]);
  const { rows: ls } = await db.query(`${LISTAS} WHERE l.retired_at IS NULL ORDER BY p.name, m.name NULLS FIRST LIMIT 500`), l = cs.map((c: any) => cirView(c, ctx)).sort((a, b) => Number(b.urgente) - Number(a.urgente) || ORDEM[a.situacao] - ORDEM[b.situacao] || +new Date(a.inicio) - +new Date(b.inicio));
  // o que as cirurgias ainda não separadas vão pedir, unidade por unidade, contra o saldo de hoje
  const { rows: faltas } = await db.query(`SELECT i.name AS nome, i.unit AS unidade, d.pede::float AS pede, s.saldo::float AS saldo, d.cirurgias::int AS cirurgias FROM (
      SELECT x.inventory_item_id AS item, c.branch_id, sum(x.quantity) AS pede, count(*) AS cirurgias FROM (${CIR}) c JOIN surgery_material_list_items x ON x.list_id = c.lista_id
       WHERE ${VIVA} AND c.kit_id IS NULL AND NOT x.on_request AND c.start_at >= now() - interval '1 day' AND (c.start_at AT TIME ZONE $1)::date <= (now() AT TIME ZONE $1)::date + $2::int GROUP BY 1, 2) d
    JOIN inventory_items i ON i.id = d.item CROSS JOIN LATERAL inventory_saldo(d.item, d.branch_id) s WHERE s.saldo < d.pede ORDER BY i.name LIMIT 100`, [ctx.timezone, q.dias]);
  const { rows: itens } = await db.query(`SELECT i.id, i.name AS nome, i.code AS codigo, i.unit AS unidade, i.category = 'opme' AS opme FROM inventory_items i WHERE ${PODE} ORDER BY i.name LIMIT 2000`);
  const { rows: procs } = await db.query(`SELECT id, name AS nome FROM procedures WHERE appointment_type = 'cirurgia' AND active ORDER BY name`), { rows: med } = await db.query(`SELECT id, name AS nome FROM professionals WHERE kind = 'medico' AND active ORDER BY name`);
  const n = (s: Situacao) => l.filter((x) => x.situacao === s).length;
  return { cirurgias: l, listas: ls.map(listaView), faltas, comparacao: await comparar(db), itens, procedimentos: procs as { id: string; nome: string }[], cirurgioes: med as { id: string; nome: string }[], regras: REGRAS, resumo: { separar: n('separar'), sem_lista: n('sem_lista'), separadas: n('separado'), conferir: n('conferir'), devolver: n('devolver'), faltas: faltas.length } };
}
/** Previsto e usado nas cirurgias conferidas, pela lista que vale hoje. */
async function comparar(db: Db) {
  const { rows } = await db.query(`WITH k AS (SELECT k.id, l.procedure_id, l.professional_id FROM surgery_material_kits k JOIN surgery_material_lists l ON l.id = k.list_id JOIN surgeries s ON s.id = k.surgery_id JOIN appointments a ON a.id = s.appointment_id WHERE in_branch(a.branch_id) AND k.closed_at > now() - interval '${REGRAS.ANALISE_DIAS} days'),
      n AS (SELECT procedure_id, professional_id, count(*)::int AS cirurgias FROM k GROUP BY 1, 2)
    SELECT p.name AS procedimento, m.name AS cirurgiao, n.cirurgias, i.name AS item, i.unit AS unidade, sum(x.separated)::float AS separado, sum(x.used)::float AS usado, sum(x.wasted)::float AS perdido, max(x.used)::float AS maximo, count(*) FILTER (WHERE x.used > 0)::int AS vezes, count(*) FILTER (WHERE x.used > v.quantity)::int AS passou,
        v.quantity::float AS lista, coalesce(v.on_request, false) AS so_se_pedir
      FROM k JOIN n ON n.procedure_id = k.procedure_id AND n.professional_id IS NOT DISTINCT FROM k.professional_id JOIN surgery_material_kit_items x ON x.kit_id = k.id JOIN inventory_items i ON i.id = x.inventory_item_id JOIN procedures p ON p.id = k.procedure_id LEFT JOIN professionals m ON m.id = k.professional_id
      LEFT JOIN surgery_material_lists l ON l.retired_at IS NULL AND l.procedure_id = k.procedure_id AND l.professional_id IS NOT DISTINCT FROM k.professional_id LEFT JOIN surgery_material_list_items v ON v.list_id = l.id AND v.inventory_item_id = x.inventory_item_id
     GROUP BY p.name, m.name, k.procedure_id, k.professional_id, n.cirurgias, i.id, i.name, i.unit, v.quantity, v.on_request ORDER BY p.name, m.name NULLS FIRST, i.name LIMIT 2000`);
  return rows.map((r: any) => { const basta = r.cirurgias >= REGRAS.MINIMO_CIRURGIAS;
    const sugestao = !basta ? null : r.lista == null ? (r.vezes * 2 >= r.cirurgias ? 'Usado em metade das vezes ou mais e fora da lista: incluir' : null) : r.maximo === 0 ? (r.so_se_pedir ? 'Nunca foi usado: tirar da lista' : 'Nunca foi usado: tirar ou deixar só se pedirem') : r.maximo < r.lista ? `Nunca passou de ${String(r.maximo).replace('.', ',')}: a lista pede ${String(r.lista).replace('.', ',')}` : r.passou * 2 >= r.cirurgias ? 'Passa da lista em metade das vezes ou mais: aumentar' : null;
    return { procedimento: r.procedimento as string, cirurgiao: r.cirurgiao as string | null, cirurgias: r.cirurgias as number, item: r.item as string, unidade: r.unidade as string, separado: r.separado as number, usado: r.usado as number, perdido: r.perdido as number, maximo: r.maximo as number, na_lista: r.lista as number | null, sugestao }; });
}
async function validarItens(db: Db, ids: string[]) {
  const { rows } = await db.query(`SELECT i.id, i.category = 'opme' AS opme, i.name FROM inventory_items i WHERE i.id = ANY($1) AND ${PODE}`, [ids]);
  if (rows.length !== ids.length) throw new AppError(422, 'ITEM_INVALIDO', 'A lista só aceita insumo, kit, medicamento comum e material especial ativos');
  return new Map(rows.map((r: any) => [r.id as string, { opme: r.opme as boolean, nome: r.name as string }]));
}
export async function gravarLista(db: Db, ctx: Ctx, b: z.infer<typeof listaSchema>) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('material:' || $1::text))`, [b.procedimento_id]);
  if (!(await db.query(`SELECT 1 FROM procedures WHERE id = $1 AND appointment_type = 'cirurgia' AND active`, [b.procedimento_id])).rowCount) throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'Escolha uma cirurgia ativa');
  if (b.cirurgiao_id && !(await db.query(`SELECT 1 FROM professionals WHERE id = $1 AND kind = 'medico' AND active`, [b.cirurgiao_id])).rowCount) throw new AppError(422, 'MEDICO_INVALIDO', 'Escolha um médico ativo');
  await validarItens(db, b.itens.map((i) => i.item_id));
  const { rows: velha } = await db.query(`UPDATE surgery_material_lists SET retired_at = now(), retired_by = $3 WHERE procedure_id = $1 AND professional_id IS NOT DISTINCT FROM $2::uuid AND retired_at IS NULL RETURNING id`, [b.procedimento_id, b.cirurgiao_id ?? null, ator(ctx)]);
  const { rows: [l] } = await db.query(`INSERT INTO surgery_material_lists (tenant_id, procedure_id, professional_id, note, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [ctx.tenantId, b.procedimento_id, b.cirurgiao_id ?? null, b.nota ?? null, ator(ctx)]);
  await db.query(`INSERT INTO surgery_material_list_items (tenant_id, list_id, inventory_item_id, quantity, on_request) SELECT $1, $2, x.item_id, x.quantidade, x.so_se_pedir FROM jsonb_to_recordset($3::jsonb) AS x(item_id uuid, quantidade numeric, so_se_pedir boolean)`, [ctx.tenantId, l.id, JSON.stringify(b.itens)]);
  await audit(db, ctx, { entity: 'surgery_material_list', entityId: l.id, action: velha.length ? 'troca' : 'cadastro', diff: { procedimento: b.procedimento_id, cirurgiao: b.cirurgiao_id ?? null, itens: b.itens.length, anterior: velha[0]?.id ?? null } });
  return listaView((await db.query(`${LISTAS} WHERE l.id = $1`, [l.id])).rows[0]);
}
export async function encerrarLista(db: Db, ctx: Ctx, listaId: string) {
  const { rowCount } = await db.query(`UPDATE surgery_material_lists SET retired_at = now(), retired_by = $2 WHERE id = $1 AND retired_at IS NULL`, [listaId, ator(ctx)]);
  if (!rowCount) throw notFound('Lista de material');
  await audit(db, ctx, { entity: 'surgery_material_list', entityId: listaId, action: 'encerramento' });
  return { id: listaId };
}
async function cirurgia(db: Db, cid: string, trava = false) {
  if (trava) await db.query(`SELECT 1 FROM surgeries WHERE id = $1 FOR UPDATE`, [cid]);
  const { rows: [c] } = await db.query(`SELECT c.* FROM (${CIR}) c WHERE c.id = $1`, [cid]);
  if (!c) throw notFound('Cirurgia');
  return c as any;
}
/** Uma cirurgia com o que separar (ou o que foi separado), o saldo da unidade dela e quanto o sistema já baixou. */
export async function ver(db: Db, ctx: Ctx, cid: string) {
  const c = await cirurgia(db, cid);
  const { rows: itens } = c.kit_id
    ? await db.query(`SELECT i.id AS item_id, i.name AS nome, i.code AS codigo, i.unit AS unidade, i.category = 'opme' AS opme, x.planned::float AS previsto, x.separated::float AS separado, x.used::float AS usado, x.wasted::float AS perdido, x.stock_delta::float AS acerto, x.stock_missing::float AS sem_saldo, false AS so_se_pedir, s.saldo::float AS saldo FROM surgery_material_kit_items x JOIN inventory_items i ON i.id = x.inventory_item_id CROSS JOIN LATERAL inventory_saldo(i.id, $2) s WHERE x.kit_id = $1 ORDER BY i.name`, [c.kit_id, c.branch_id])
    : await db.query(`SELECT i.id AS item_id, i.name AS nome, i.code AS codigo, i.unit AS unidade, i.category = 'opme' AS opme, x.quantity::float AS previsto, x.quantity::float AS separado, NULL::float AS usado, NULL::float AS perdido, NULL::float AS acerto, NULL::float AS sem_saldo, x.on_request AS so_se_pedir, s.saldo::float AS saldo FROM surgery_material_list_items x JOIN inventory_items i ON i.id = x.inventory_item_id CROSS JOIN LATERAL inventory_saldo(i.id, $2) s WHERE x.list_id = $1 ORDER BY x.on_request, i.name`, [c.lista_id, c.branch_id]);
  const { rows: [l] } = c.kit_lista || c.lista_id ? await db.query(`${LISTAS} WHERE l.id = $1`, [c.kit_lista ?? c.lista_id]) : { rows: [] as any[] };
  return { ...cirView(c, ctx), lista: l ? { cirurgiao: l.cirurgiao as string | null, nota: l.note as string | null } : null, itens: itens as { item_id: string; nome: string; codigo: string; unidade: string; opme: boolean; previsto: number; separado: number; usado: number | null; perdido: number | null; acerto: number | null; sem_saldo: number | null; so_se_pedir: boolean; saldo: number }[] };
}
export async function separar(db: Db, ctx: Ctx, cid: string, b: z.infer<typeof separarSchema>) {
  const c = await cirurgia(db, cid, true);
  if (!['agendado', 'confirmado', 'em_atendimento'].includes(c.status)) throw new AppError(422, 'CIRURGIA_ENCERRADA', 'Só se separa material para cirurgia marcada ou em andamento');
  const itens = b.itens.filter((i) => i.quantidade > 0); if (!itens.length) throw new AppError(422, 'SEM_ITENS', 'Informe a quantidade de ao menos um item');
  await validarItens(db, itens.map((i) => i.item_id));
  // separar de novo troca a separação anterior, que fica guardada
  if (c.kit_id) await db.query(`UPDATE surgery_material_kits SET returned_at = now(), returned_by = $2, return_reason = 'Separado de novo' WHERE id = $1`, [c.kit_id, ator(ctx)]);
  const { rows: [k] } = await db.query(`INSERT INTO surgery_material_kits (tenant_id, surgery_id, list_id, note, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [ctx.tenantId, cid, c.lista_id, b.nota ?? null, ator(ctx)]);
  // o que a lista pede e não foi separado entra com zero, para aparecer na comparação
  await db.query(`INSERT INTO surgery_material_kit_items (tenant_id, kit_id, inventory_item_id, planned, separated)
    SELECT $1, $2, coalesce(x.item_id, l.inventory_item_id), coalesce(l.quantity, 0), coalesce(x.quantidade, 0) FROM jsonb_to_recordset($3::jsonb) AS x(item_id uuid, quantidade numeric) FULL JOIN (SELECT inventory_item_id, quantity FROM surgery_material_list_items WHERE list_id = $4) l ON l.inventory_item_id = x.item_id`, [ctx.tenantId, k.id, JSON.stringify(itens), c.lista_id]);
  await audit(db, ctx, { entity: 'surgery_material_kit', entityId: k.id, action: c.kit_id ? 'nova_separacao' : 'separacao', diff: { cirurgia: cid, itens: itens.length } });
  return ver(db, ctx, cid);
}
export async function devolver(db: Db, ctx: Ctx, cid: string, b: z.infer<typeof devolverSchema>) {
  const c = await cirurgia(db, cid, true);
  if (!c.kit_id) throw new AppError(422, 'SEM_SEPARACAO', 'Não há material separado para esta cirurgia');
  if (c.closed_at) throw new AppError(409, 'JA_CONFERIDO', 'O material desta cirurgia já foi conferido');
  if (c.status === 'realizado') throw new AppError(422, 'CIRURGIA_REALIZADA', 'A cirurgia foi feita: confira o que foi usado');
  await db.query(`UPDATE surgery_material_kits SET returned_at = now(), returned_by = $2, return_reason = $3 WHERE id = $1`, [c.kit_id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'surgery_material_kit', entityId: c.kit_id, action: 'devolucao', reason: b.motivo });
  return ver(db, ctx, cid);
}
export async function conferir(db: Db, ctx: Ctx, cid: string, b: z.infer<typeof conferirSchema>) {
  const c = await cirurgia(db, cid, true);
  if (!c.kit_id) throw new AppError(422, 'SEM_SEPARACAO', 'Não há material separado para esta cirurgia');
  if (c.closed_at) throw new AppError(409, 'JA_CONFERIDO', 'O material desta cirurgia já foi conferido');
  if (c.status !== 'realizado') throw new AppError(422, 'CIRURGIA_NAO_REALIZADA', 'Confira depois que a cirurgia estiver como realizada');
  const { rows: sep } = await db.query(`SELECT x.inventory_item_id AS id, i.category = 'opme' AS opme, i.name AS nome, x.separated::float AS separado FROM surgery_material_kit_items x JOIN inventory_items i ON i.id = x.inventory_item_id WHERE x.kit_id = $1`, [c.kit_id]);
  const no = new Map(sep.map((x: any) => [x.id as string, x])), vem = new Set(b.itens.map((i) => i.item_id)), falta = sep.filter((x: any) => x.separado > 0 && !vem.has(x.id));
  if (falta.length) throw new AppError(422, 'ITENS_SEM_CONFERENCIA', `Informe o que foi usado de: ${falta.map((x: any) => x.nome).join(', ')}`);
  const extras = b.itens.filter((i) => !no.has(i.item_id)), novos = extras.length ? await validarItens(db, extras.map((i) => i.item_id)) : new Map<string, { opme: boolean; nome: string }>(), nota = `Cirurgia ${c.protocol}: conferência do material`;
  const todos = [...b.itens, ...sep.filter((x: any) => !vem.has(x.id)).map((x: any) => ({ item_id: x.id as string, usado: 0, perdido: 0 }))].sort((x, y) => x.item_id.localeCompare(y.item_id)), avisos: string[] = [];
  await db.query(`SELECT 1 FROM inventory_items WHERE id = ANY($1) ORDER BY id FOR UPDATE`, [todos.map((i) => i.item_id)]);
  for (const i of todos) {
    const x = no.get(i.item_id) as any, opme = x?.opme ?? novos.get(i.item_id)!.opme, nome = x?.nome ?? novos.get(i.item_id)!.nome; let acerto = 0, sem = 0;
    if (!opme) {
      const { rows: mv } = await db.query(`SELECT m.lot_id, l.lot, l.expires_on::text AS validade, sum(m.quantity)::float AS q FROM inventory_movements m LEFT JOIN inventory_lots l ON l.id = m.lot_id WHERE m.appointment_id = $1 AND m.inventory_item_id = $2 AND m.type = 'baixa' GROUP BY m.lot_id, l.lot, l.expires_on ORDER BY l.expires_on DESC NULLS FIRST`, [c.appointment_id, i.item_id]);
      const baixado = r3(mv.reduce((s: number, m: any) => s + m.q, 0)), gasto = r3(i.usado + i.perdido); let dif = r3(gasto - baixado);
      if (dif > 0) {
        const { rows: [s] } = await db.query(`SELECT saldo::float FROM inventory_saldo($1, $2)`, [i.item_id, c.branch_id]), tem = Math.min(dif, Math.max(0, s.saldo)); sem = r3(dif - tem); acerto = r3(tem);
        if (tem > 0) await saida(db, ctx, i.item_id, tem, nota, c.branch_id);
        if (sem > 0) avisos.push(`${nome}: faltou saldo para baixar ${String(sem).replace('.', ',')}`);
      } else for (const m of mv) { if (dif >= 0) break; const volta = r3(Math.min(-dif, m.q)); dif = r3(dif + volta);
        // lote recolhido não volta ao estoque (ADR-724)
        try { await entrada(db, ctx, i.item_id, volta, { lote: m.lot, validade: m.validade, nota: `${nota}, sobra devolvida`, unidade: c.branch_id }); acerto = r3(acerto - volta); } catch (e) { if (!(e instanceof AppError)) throw e; avisos.push(`${nome}: a sobra não voltou ao estoque (${e.message})`); } }
    }
    if (x) await db.query(`UPDATE surgery_material_kit_items SET used = $3, wasted = $4, stock_delta = $5, stock_missing = $6 WHERE kit_id = $1 AND inventory_item_id = $2`, [c.kit_id, i.item_id, i.usado, i.perdido, acerto, sem || null]);
    else await db.query(`INSERT INTO surgery_material_kit_items (tenant_id, kit_id, inventory_item_id, used, wasted, stock_delta, stock_missing) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [ctx.tenantId, c.kit_id, i.item_id, i.usado, i.perdido, acerto, sem || null]);
  }
  await db.query(`UPDATE surgery_material_kits SET closed_at = now(), closed_by = $2, closing_note = $3 WHERE id = $1`, [c.kit_id, ator(ctx), b.nota ?? null]);
  await audit(db, ctx, { entity: 'surgery_material_kit', entityId: c.kit_id, action: 'conferencia', diff: { cirurgia: cid, itens: todos.length, extras: extras.length, avisos } });
  return { ...(await ver(db, ctx, cid)), avisos };
}
/** Meu dia: separar até amanhã, conferir e devolver; o destaque é o que já passou da hora. Só conta cirurgia com lista. */
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE (c.kit_id IS NULL AND (c.start_at AT TIME ZONE $1)::date <= (now() AT TIME ZONE $1)::date) OR ${CAIU} OR (c.status = 'realizado' AND coalesce(c.finished_at, c.start_at) < now() - interval '${REGRAS.CONFERIR_H} hours'))::int AS extra FROM (${CIR}) c
  WHERE (c.kit_id IS NULL AND c.lista_id IS NOT NULL AND c.status IN ('agendado', 'confirmado') AND (c.start_at AT TIME ZONE $1)::date BETWEEN (now() AT TIME ZONE $1)::date AND (now() AT TIME ZONE $1)::date + 1) OR (c.kit_id IS NOT NULL AND c.closed_at IS NULL AND (c.status = 'realizado' OR ${CAIU}))`;
