/**
 * Gestão administrativa (ADR-420 a ADR-429).
 *  - Documentos regulatórios (alvará, licença sanitária, AVCB, CNES, licença ambiental, registro no conselho): validade,
 *    responsável e antecedência do alerta; renovação com histórico (a nova validade precisa ser maior).
 *  - Frota: veículos e ambulâncias, saída e retorno com km (uma saída aberta por veículo), abastecimento com consumo
 *    médio, revisão por km; veículo com licenciamento ou seguro vencido não sai.
 *  - Ausências planejadas da equipe: férias, folgas, licenças e cursos; limite de ausentes por setor (só o admin passa
 *    do limite, e fica marcado).
 *  - Resumo para a tela e o contador do menu.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const quem = (ctx: Ctx) => `${ctx.actorType}:${ctx.actorId}`;
const nome = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
const AVISO_VEICULO_DIAS = 30, AVISO_REVISAO_KM = 500;

// ------------------------------------------------------------------ documentos regulatórios (ADR-420 a ADR-422)
const TIPOS_DOC = ['alvara_funcionamento', 'licenca_sanitaria', 'avcb', 'cnes', 'licenca_ambiental', 'registro_conselho', 'outro'] as const;
export const documentoSchema = z.object({
  tipo: z.enum(TIPOS_DOC), titulo: texto(3, 120), numero: texto(1, 60).optional(), orgao: texto(2, 120).optional(),
  validade: data, responsavel: texto(3, 120), aviso_dias: z.number().int().min(15).max(180).default(60),
}).strict();
export const documentoPatchSchema = z.object({
  titulo: texto(3, 120).optional(), numero: texto(1, 60).optional(), orgao: texto(2, 120).optional(), responsavel: texto(3, 120).optional(),
  aviso_dias: z.number().int().min(15).max(180).optional(), ativo: z.boolean().optional(),
}).strict().refine((b) => Object.keys(b).length > 0, 'nada para alterar');

export async function criarDocumento(db: Db, ctx: Ctx, b: z.infer<typeof documentoSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO regulatory_documents (tenant_id, kind, title, number, issuer, expires_on, owner, alert_days, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, b.tipo, b.titulo, b.numero ?? null, b.orgao ?? null, b.validade, b.responsavel, b.aviso_dias, nome(ctx)]);
  await audit(db, ctx, { entity: 'regulatory_document', entityId: r.id, action: 'criar_documento_regulatorio', diff: { tipo: b.tipo, validade: b.validade } });
  return { id: r.id as string };
}
export async function editarDocumento(db: Db, ctx: Ctx, id: string, b: z.infer<typeof documentoPatchSchema>) {
  const { rows: [r] } = await db.query(
    `UPDATE regulatory_documents SET title = COALESCE($2, title), number = COALESCE($3, number), issuer = COALESCE($4, issuer), owner = COALESCE($5, owner),
            alert_days = COALESCE($6, alert_days), active = COALESCE($7, active), updated_by = $8, updated_at = now() WHERE id = $1 RETURNING id`,
    [id, b.titulo ?? null, b.numero ?? null, b.orgao ?? null, b.responsavel ?? null, b.aviso_dias ?? null, b.ativo ?? null, nome(ctx)]);
  if (!r) throw new AppError(404, 'DOCUMENTO_NAO_ENCONTRADO', 'Documento não encontrado');
  await audit(db, ctx, { entity: 'regulatory_document', entityId: id, action: 'editar_documento_regulatorio', diff: b });
  return { ok: true };
}
export async function documentos(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT id, kind AS tipo, title AS titulo, number AS numero, issuer AS orgao, expires_on AS validade, owner AS responsavel, alert_days AS aviso_dias, active AS ativo,
            (expires_on - (now() AT TIME ZONE $1)::date) AS dias_restantes
       FROM regulatory_documents WHERE active OR $2 ORDER BY active DESC, expires_on`, [ctx.timezone, ctx.role === 'admin']);
  return { documentos: rows.map((d) => ({ ...d, situacao: d.dias_restantes < 0 ? 'vencido' : d.dias_restantes <= d.aviso_dias ? 'a_vencer' : 'em_dia' })) };
}
export const renovacaoSchema = z.object({ nova_validade: data, numero: texto(1, 60).optional(), nota: texto(0, 500).optional() }).strict();
export async function renovarDocumento(db: Db, ctx: Ctx, id: string, b: z.infer<typeof renovacaoSchema>) {
  const { rows: [d] } = await db.query(`SELECT expires_on::text AS validade, active FROM regulatory_documents WHERE id = $1 FOR UPDATE`, [id]);
  if (!d || !d.active) throw new AppError(404, 'DOCUMENTO_NAO_ENCONTRADO', 'Documento não encontrado');
  if (b.nova_validade <= d.validade) throw new AppError(400, 'VALIDADE_NAO_AUMENTA', `A nova validade precisa ser depois de ${d.validade}`);
  await db.query(`INSERT INTO regulatory_renewals (tenant_id, document_id, old_expires_on, new_expires_on, new_number, note, renewed_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [ctx.tenantId, id, d.validade, b.nova_validade, b.numero ?? null, b.nota || null, nome(ctx)]);
  await db.query(`UPDATE regulatory_documents SET expires_on = $2, number = COALESCE($3, number), updated_by = $4, updated_at = now() WHERE id = $1`,
    [id, b.nova_validade, b.numero ?? null, nome(ctx)]);
  await audit(db, ctx, { entity: 'regulatory_document', entityId: id, action: 'renovar_documento_regulatorio', diff: { de: d.validade, para: b.nova_validade } });
  return { ok: true };
}
export async function renovacoes(db: Db, id: string) {
  const { rows } = await db.query(
    `SELECT old_expires_on AS de, new_expires_on AS para, new_number AS numero, note AS nota, renewed_by AS por, renewed_at AS em
       FROM regulatory_renewals WHERE document_id = $1 ORDER BY renewed_at DESC`, [id]);
  return { renovacoes: rows };
}

// ------------------------------------------------------------------ frota (ADR-423 a ADR-426)
const placa = z.string().trim().toUpperCase().transform((s) => s.replace(/[-\s]/g, '')).pipe(z.string().regex(/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/, 'placa inválida'));
export const veiculoSchema = z.object({
  placa, modelo: texto(2, 80), tipo: z.enum(['ambulancia_basica', 'ambulancia_uti', 'administrativo', 'outro']),
  km: z.number().int().min(0).max(3_000_000), licenciamento: data, seguro: data, revisao_a_cada_km: z.number().int().min(1000).max(100000).default(10000),
  ultima_revisao_km: z.number().int().min(0).max(3_000_000).optional(),
}).strict().refine((b) => (b.ultima_revisao_km ?? 0) <= b.km, { message: 'a última revisão não pode passar do km atual', path: ['ultima_revisao_km'] });
export const veiculoPatchSchema = z.object({
  modelo: texto(2, 80).optional(), licenciamento: data.optional(), seguro: data.optional(), revisao_a_cada_km: z.number().int().min(1000).max(100000).optional(), ativo: z.boolean().optional(),
}).strict().refine((b) => Object.keys(b).length > 0, 'nada para alterar');

export async function criarVeiculo(db: Db, ctx: Ctx, b: z.infer<typeof veiculoSchema>) {
  const { rows: [dup] } = await db.query(`SELECT 1 FROM fleet_vehicles WHERE plate = $1`, [b.placa]);
  if (dup) throw new AppError(409, 'PLACA_CADASTRADA', 'Já existe um veículo com esta placa');
  const { rows: [r] } = await db.query(
    `INSERT INTO fleet_vehicles (tenant_id, plate, model, kind, odometer, license_expires_on, insurance_expires_on, service_every_km, last_service_km, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, b.placa, b.modelo, b.tipo, b.km, b.licenciamento, b.seguro, b.revisao_a_cada_km, b.ultima_revisao_km ?? b.km, nome(ctx)]);
  await audit(db, ctx, { entity: 'vehicle', entityId: r.id, action: 'criar_veiculo', diff: { placa: b.placa, tipo: b.tipo } });
  return { id: r.id as string };
}
export async function editarVeiculo(db: Db, ctx: Ctx, id: string, b: z.infer<typeof veiculoPatchSchema>) {
  const { rows: [r] } = await db.query(
    `UPDATE fleet_vehicles SET model = COALESCE($2, model), license_expires_on = COALESCE($3, license_expires_on), insurance_expires_on = COALESCE($4, insurance_expires_on),
            service_every_km = COALESCE($5, service_every_km), active = COALESCE($6, active), updated_by = $7, updated_at = now() WHERE id = $1 RETURNING id`,
    [id, b.modelo ?? null, b.licenciamento ?? null, b.seguro ?? null, b.revisao_a_cada_km ?? null, b.ativo ?? null, nome(ctx)]);
  if (!r) throw new AppError(404, 'VEICULO_NAO_ENCONTRADO', 'Veículo não encontrado');
  await audit(db, ctx, { entity: 'vehicle', entityId: id, action: 'editar_veiculo', diff: b });
  return { ok: true };
}

const situacaoVeiculo = (v: any) => {
  const alertas: string[] = [];
  if (v.dias_licenciamento < 0) alertas.push('licenciamento vencido'); else if (v.dias_licenciamento <= AVISO_VEICULO_DIAS) alertas.push(`licenciamento vence em ${v.dias_licenciamento} dia(s)`);
  if (v.dias_seguro < 0) alertas.push('seguro vencido'); else if (v.dias_seguro <= AVISO_VEICULO_DIAS) alertas.push(`seguro vence em ${v.dias_seguro} dia(s)`);
  const faltam = v.service_every_km - (v.odometer - v.last_service_km);
  if (faltam <= 0) alertas.push(`revisão atrasada em ${-faltam} km`); else if (faltam <= AVISO_REVISAO_KM) alertas.push(`revisão em ${faltam} km`);
  return { alertas, irregular: v.dias_licenciamento < 0 || v.dias_seguro < 0, revisao_em_km: faltam };
};
export async function veiculos(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT v.*, (v.license_expires_on - (now() AT TIME ZONE $1)::date) AS dias_licenciamento, (v.insurance_expires_on - (now() AT TIME ZONE $1)::date) AS dias_seguro,
            t.driver, t.destination, t.out_at,
            (SELECT round(avg(x.kml), 1) FROM (SELECT (f.km - lag(f.km) OVER (ORDER BY f.km)) / f.liters AS kml FROM vehicle_fuelings f WHERE f.vehicle_id = v.id ORDER BY f.km DESC LIMIT 6) x
              WHERE x.kml IS NOT NULL) AS consumo_medio
       FROM fleet_vehicles v LEFT JOIN vehicle_trips t ON t.vehicle_id = v.id AND t.in_at IS NULL
      WHERE v.active OR $2 ORDER BY v.active DESC, v.kind, v.plate`, [ctx.timezone, ctx.role === 'admin']);
  return {
    veiculos: rows.map((v) => ({
      id: v.id, placa: v.plate, modelo: v.model, tipo: v.kind, km: v.odometer, licenciamento: v.license_expires_on, seguro: v.insurance_expires_on,
      revisao_a_cada_km: v.service_every_km, ultima_revisao_km: v.last_service_km, ativo: v.active, consumo_medio: v.consumo_medio === null ? null : Number(v.consumo_medio),
      em_uso: v.driver ? { motorista: v.driver, destino: v.destination, desde: v.out_at } : null, ...situacaoVeiculo(v),
    })),
  };
}
async function veiculo(db: Db, ctx: Ctx, id: string) {
  const { rows: [v] } = await db.query(
    `SELECT *, (license_expires_on - (now() AT TIME ZONE $2)::date) AS dias_licenciamento, (insurance_expires_on - (now() AT TIME ZONE $2)::date) AS dias_seguro
       FROM fleet_vehicles WHERE id = $1 FOR UPDATE`, [id, ctx.timezone]);
  if (!v || !v.active) throw new AppError(404, 'VEICULO_NAO_ENCONTRADO', 'Veículo não encontrado');
  return v;
}
export const saidaSchema = z.object({ motorista: texto(3, 120), destino: texto(2, 160), finalidade: texto(3, 200), km: z.number().int().min(0).max(3_000_000) }).strict();
export async function saida(db: Db, ctx: Ctx, id: string, b: z.infer<typeof saidaSchema>) {
  const v = await veiculo(db, ctx, id);
  const s = situacaoVeiculo(v);
  if (s.irregular) throw new AppError(409, 'VEICULO_IRREGULAR', `O veículo não pode sair: ${s.alertas.filter((a) => /vencido/.test(a)).join(' e ')}`);
  const { rows: [aberta] } = await db.query(`SELECT driver FROM vehicle_trips WHERE vehicle_id = $1 AND in_at IS NULL`, [id]);
  if (aberta) throw new AppError(409, 'VEICULO_EM_USO', `O veículo está em uso (${aberta.driver}); registre o retorno antes`);
  if (b.km < v.odometer) throw new AppError(400, 'KM_MENOR', `O km de saída não pode ser menor que o atual (${v.odometer})`);
  const { rows: [r] } = await db.query(
    `INSERT INTO vehicle_trips (tenant_id, vehicle_id, driver, destination, purpose, start_km, out_reg_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, id, b.motorista, b.destino, b.finalidade, b.km, nome(ctx)]);
  await db.query(`UPDATE fleet_vehicles SET odometer = $2 WHERE id = $1`, [id, b.km]);
  await audit(db, ctx, { entity: 'vehicle', entityId: id, action: 'saida_veiculo', diff: { motorista: b.motorista, destino: b.destino, km: b.km } });
  return { id: r.id as string, avisos: s.alertas };
}
export const retornoSchema = z.object({ km: z.number().int().min(0).max(3_000_000) }).strict();
export async function retorno(db: Db, ctx: Ctx, id: string, b: z.infer<typeof retornoSchema>) {
  await veiculo(db, ctx, id);
  const { rows: [t] } = await db.query(`SELECT id, start_km FROM vehicle_trips WHERE vehicle_id = $1 AND in_at IS NULL FOR UPDATE`, [id]);
  if (!t) throw new AppError(409, 'VEICULO_DISPONIVEL', 'O veículo não está em uso');
  if (b.km < t.start_km) throw new AppError(400, 'KM_MENOR', `O km de retorno não pode ser menor que o de saída (${t.start_km})`);
  if (b.km - t.start_km > 3000) throw new AppError(400, 'KM_EXCESSIVO', 'Mais de 3.000 km numa saída: confira o km');
  await db.query(`UPDATE vehicle_trips SET end_km = $2, in_at = now(), in_reg_by = $3 WHERE id = $1`, [t.id, b.km, nome(ctx)]);
  await db.query(`UPDATE fleet_vehicles SET odometer = GREATEST(odometer, $2) WHERE id = $1`, [id, b.km]);
  await audit(db, ctx, { entity: 'vehicle', entityId: id, action: 'retorno_veiculo', diff: { km: b.km, rodados: b.km - t.start_km } });
  return { ok: true, rodados: b.km - t.start_km };
}
export const abastecimentoSchema = z.object({ km: z.number().int().min(0).max(3_000_000), litros: z.number().positive().max(300), valor: z.number().positive().max(100000).optional() }).strict();
export async function abastecer(db: Db, ctx: Ctx, id: string, b: z.infer<typeof abastecimentoSchema>) {
  const v = await veiculo(db, ctx, id);
  const { rows: [ult] } = await db.query(`SELECT km FROM vehicle_fuelings WHERE vehicle_id = $1 ORDER BY km DESC LIMIT 1`, [id]);
  if (ult && b.km <= ult.km) throw new AppError(400, 'KM_MENOR', `O km precisa ser maior que o do último abastecimento (${ult.km})`);
  if (b.km < v.last_service_km) throw new AppError(400, 'KM_MENOR', 'km abaixo da última revisão: confira');
  await db.query(`INSERT INTO vehicle_fuelings (tenant_id, vehicle_id, km, liters, amount, reg_by) VALUES ($1,$2,$3,$4,$5,$6)`,
    [ctx.tenantId, id, b.km, b.litros, b.valor ?? null, nome(ctx)]);
  await db.query(`UPDATE fleet_vehicles SET odometer = GREATEST(odometer, $2) WHERE id = $1`, [id, b.km]);
  await audit(db, ctx, { entity: 'vehicle', entityId: id, action: 'abastecer_veiculo', diff: { km: b.km, litros: b.litros } });
  return { ok: true, consumo: ult ? Math.round(((b.km - ult.km) / b.litros) * 10) / 10 : null };
}
export const revisaoSchema = z.object({ km: z.number().int().min(0).max(3_000_000) }).strict();
export async function registrarRevisao(db: Db, ctx: Ctx, id: string, b: z.infer<typeof revisaoSchema>) {
  const v = await veiculo(db, ctx, id);
  if (b.km < v.last_service_km) throw new AppError(400, 'KM_MENOR', 'km abaixo da revisão anterior');
  await db.query(`UPDATE fleet_vehicles SET last_service_km = $2, odometer = GREATEST(odometer, $2), updated_by = $3, updated_at = now() WHERE id = $1`, [id, b.km, nome(ctx)]);
  await audit(db, ctx, { entity: 'vehicle', entityId: id, action: 'revisao_veiculo', diff: { km: b.km } });
  return { ok: true };
}
export async function historicoVeiculo(db: Db, id: string) {
  const [{ rows: viagens }, { rows: abastecimentos }] = await Promise.all([
    db.query(`SELECT driver AS motorista, destination AS destino, purpose AS finalidade, start_km AS km_saida, end_km AS km_retorno, out_at AS saida, in_at AS retorno
                FROM vehicle_trips WHERE vehicle_id = $1 ORDER BY out_at DESC LIMIT 30`, [id]),
    db.query(`SELECT km, liters::float AS litros, amount::float AS valor, fueled_at AS em, reg_by AS por FROM vehicle_fuelings WHERE vehicle_id = $1 ORDER BY km DESC LIMIT 20`, [id]),
  ]);
  return { viagens, abastecimentos };
}

// ------------------------------------------------------------------ ausências da equipe (ADR-427, ADR-428)
export const ausenciaSchema = z.object({
  pessoa: texto(3, 120), setor: texto(2, 80), tipo: z.enum(['ferias', 'folga', 'licenca', 'curso', 'outro']), de: data, ate: data,
  obs: texto(0, 300).optional(), forcar: z.boolean().optional(),
}).strict();
async function excessos(db: Db, setor: string, de: string, ate: string, ignorar: string | null = null) {
  const { rows: [lim] } = await db.query(`SELECT max_absent FROM absence_limits WHERE lower(sector) = lower($1)`, [setor]);
  if (!lim) return { limite: null as number | null, dias: [] as { dia: string; ausentes: number }[] };
  const { rows } = await db.query(
    `SELECT d::date::text AS dia, count(a.id)::int AS ausentes
       FROM generate_series($2::date, $3::date, interval '1 day') d
       LEFT JOIN staff_absences a ON a.status = 'ativa' AND lower(a.sector) = lower($1) AND d::date BETWEEN a.date_from AND a.date_to AND a.id IS DISTINCT FROM $4::uuid
      GROUP BY d ORDER BY d`, [setor, de, ate, ignorar]);
  return { limite: lim.max_absent as number, dias: rows.filter((r) => r.ausentes + 1 > lim.max_absent) };
}
export async function registrarAusencia(db: Db, ctx: Ctx, b: z.infer<typeof ausenciaSchema>) {
  if (b.ate < b.de) throw new AppError(400, 'PERIODO_INVALIDO', 'O fim precisa ser no mesmo dia ou depois do início');
  const dias = (Date.parse(b.ate) - Date.parse(b.de)) / 86400_000;
  if (dias > 60) throw new AppError(400, 'PERIODO_LONGO', 'Uma ausência vai até 61 dias; registre em partes');
  const { rows: [sob] } = await db.query(
    `SELECT date_from::text AS de, date_to::text AS ate FROM staff_absences WHERE status = 'ativa' AND lower(person) = lower($1) AND daterange(date_from, date_to, '[]') && daterange($2::date, $3::date, '[]') LIMIT 1`,
    [b.pessoa, b.de, b.ate]);
  if (sob) throw new AppError(409, 'AUSENCIA_SOBREPOSTA', `${b.pessoa} já tem ausência de ${sob.de} a ${sob.ate}`);
  const ex = await excessos(db, b.setor, b.de, b.ate);
  if (ex.dias.length && !(b.forcar && ctx.role === 'admin'))
    throw new AppError(409, 'LIMITE_DE_AUSENTES', `O setor ${b.setor} já tem o máximo de ${ex.limite} ausente(s) em ${ex.dias.length} dia(s) (a partir de ${ex.dias[0].dia.split('-').reverse().join('/')})${ctx.role === 'admin' ? '; confirme para registrar mesmo assim' : '; fale com a administração'}`);
  const { rows: [r] } = await db.query(
    `INSERT INTO staff_absences (tenant_id, person, sector, kind, date_from, date_to, note, over_limit, created_by_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, b.pessoa, b.setor, b.tipo, b.de, b.ate, b.obs || null, ex.dias.length > 0, quem(ctx), nome(ctx)]);
  await audit(db, ctx, { entity: 'staff_absence', entityId: r.id, action: 'registrar_ausencia', diff: { setor: b.setor, tipo: b.tipo, de: b.de, ate: b.ate, acima_do_limite: ex.dias.length > 0 } });
  return { id: r.id as string, acima_do_limite: ex.dias.length > 0 };
}
export const listaAusenciasSchema = z.object({ de: data.optional(), ate: data.optional(), setor: texto(2, 80).optional() });
export async function ausencias(db: Db, ctx: Ctx, q: z.infer<typeof listaAusenciasSchema>) {
  const { rows: [{ hoje }] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  const de = q.de ?? hoje; const ate = q.ate ?? new Date(Date.parse(de) + 30 * 86400_000).toISOString().slice(0, 10);
  if (ate < de || Date.parse(ate) - Date.parse(de) > 366 * 86400_000) throw new AppError(400, 'PERIODO_INVALIDO', 'Período de até um ano');
  const { rows } = await db.query(
    `SELECT id, person AS pessoa, sector AS setor, kind AS tipo, date_from::text AS de, date_to::text AS ate, note AS obs, over_limit AS acima_do_limite,
            created_by AS por, created_by_id = $4 AS minha, ($5::date BETWEEN date_from AND date_to) AS hoje
       FROM staff_absences WHERE status = 'ativa' AND date_to >= $1::date AND date_from <= $2::date AND ($3::text IS NULL OR lower(sector) = lower($3))
      ORDER BY date_from, sector, person LIMIT 500`, [de, ate, q.setor ?? null, quem(ctx), hoje]);
  const { rows: limites } = await db.query(`SELECT sector AS setor, max_absent AS maximo FROM absence_limits ORDER BY sector`);
  return { de, ate, ausencias: rows, limites };
}
export async function cancelarAusencia(db: Db, ctx: Ctx, id: string) {
  const { rows: [a] } = await db.query(`SELECT status, created_by_id FROM staff_absences WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw new AppError(404, 'AUSENCIA_NAO_ENCONTRADA', 'Ausência não encontrada');
  if (a.created_by_id !== quem(ctx) && ctx.role !== 'admin') throw new AppError(403, 'NAO_E_SUA_AUSENCIA', 'Só quem registrou (ou o admin) cancela');
  if (a.status !== 'ativa') throw new AppError(409, 'AUSENCIA_CANCELADA', 'A ausência já foi cancelada');
  await db.query(`UPDATE staff_absences SET status = 'cancelada', canceled_by = $2, canceled_at = now() WHERE id = $1`, [id, nome(ctx)]);
  await audit(db, ctx, { entity: 'staff_absence', entityId: id, action: 'cancelar_ausencia', oldStatus: 'ativa', newStatus: 'cancelada' });
  return { ok: true };
}
export const limiteSchema = z.object({ setor: texto(2, 80), maximo: z.number().int().min(1).max(50) }).strict();
export async function definirLimite(db: Db, ctx: Ctx, b: z.infer<typeof limiteSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO absence_limits (tenant_id, sector, max_absent, updated_by) VALUES ($1,$2,$3,$4)
     ON CONFLICT (tenant_id, lower(sector)) DO UPDATE SET max_absent = EXCLUDED.max_absent, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING id`,
    [ctx.tenantId, b.setor, b.maximo, nome(ctx)]);
  await audit(db, ctx, { entity: 'absence_limit', entityId: r.id, action: 'definir_limite_ausencias', diff: b });
  return { ok: true };
}

// ------------------------------------------------------------------ resumo (ADR-429)
export async function resumo(db: Db, ctx: Ctx) {
  const [{ documentos: docs }, { veiculos: vs }] = await Promise.all([documentos(db, { ...ctx, role: 'recepcao' }), veiculos(db, { ...ctx, role: 'recepcao' })]);
  const { rows: [a] } = await db.query(
    `SELECT count(*) FILTER (WHERE (now() AT TIME ZONE $1)::date BETWEEN date_from AND date_to)::int AS ausentes_hoje,
            count(*) FILTER (WHERE date_from > (now() AT TIME ZONE $1)::date AND date_from <= (now() AT TIME ZONE $1)::date + 7)::int AS ausencias_7_dias
       FROM staff_absences WHERE status = 'ativa'`, [ctx.timezone]);
  const r = {
    documentos_vencidos: docs.filter((d) => d.situacao === 'vencido').length, documentos_a_vencer: docs.filter((d) => d.situacao === 'a_vencer').length,
    veiculos_em_uso: vs.filter((v) => v.em_uso).length, veiculos_irregulares: vs.filter((v) => v.irregular).length,
    revisoes_pendentes: vs.filter((v) => v.revisao_em_km <= 0).length, ...a,
  };
  return { ...r, atencao: r.documentos_vencidos + r.veiculos_irregulares };
}
