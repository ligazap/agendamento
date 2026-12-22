/**
 * Limites clínicos numa aba só (ADR-347).
 *  - Reúne as configurações de uma linha por hospital das regras da agenda (migrations 201 a 215): função renal,
 *    hidratação e dose do contraste, jejum do diabético e da criança, plaquetas, neutropenia, PET-CT, ressonância,
 *    radiação, sedação, diálise e as metas de qualidade. As regras por preparo, procedimento ou convênio seguem nas
 *    abas próprias (o item traz a aba).
 *  - Mudar um valor = desativar a configuração ativa e criar a nova na mesma transação (o gatilho regra_so_desativa
 *    não deixa editar). O histórico fica nas tabelas e cada troca vai para a auditoria (clinical_limit).
 *  - Faixas iguais às CHECK das migrations; a validação aqui devolve 422 antes do banco.
 *  - Desativar volta a regra para "não vale".
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

type Campo =
  | { col: string; nome: string; rotulo: string; tipo: 'inteiro' | 'decimal'; unidade: string; min: number; max: number }
  | { col: string; nome: string; rotulo: string; tipo: 'hora'; unidade: string; min?: string; max?: string }
  | { col: string; nome: string; rotulo: string; tipo: 'modalidades'; unidade: string; opcoes: string[] };

type Limite = { chave: string; tabela: string; area: string; nome: string; regra: string; aba: string; campos: Campo[]; checar?: (v: Record<string, any>) => string | null };

const n = (col: string, nome: string, rotulo: string, unidade: string, min: number, max: number, tipo: 'inteiro' | 'decimal' = 'inteiro'): Campo =>
  ({ col, nome, rotulo, tipo, unidade, min, max });
const h = (col: string, nome: string, rotulo: string, min?: string, max?: string): Campo => ({ col, nome, rotulo, tipo: 'hora', unidade: 'hora local', min, max });
const m = (col: string, nome: string, rotulo: string, opcoes: string[]): Campo => ({ col, nome, rotulo, tipo: 'modalidades', unidade: 'modalidades', opcoes });

export const AREAS = ['Contraste e função renal', 'Jejum e preparo', 'Laboratório antes do exame', 'PET-CT e medicina nuclear',
  'Ressonância e mamografia', 'Radiação e dose', 'Sedação, acesso venoso e diálise', 'Metas de qualidade'] as const;

export const LIMITES: Limite[] = [
  { chave: 'funcao_renal', tabela: 'contrast_renal_settings', area: AREAS[0], nome: 'Função renal antes do contraste', regra: 'ADR-226', aba: 'contrasterenal',
    campos: [n('min_egfr', 'tfg_minima', 'Filtração mínima', 'mL/min/1,73 m²', 10, 90, 'decimal'), n('validity_days', 'validade_dias', 'Validade da creatinina', 'dias', 1, 180)] },
  { chave: 'hidratacao', tabela: 'contrast_hydration_settings', area: AREAS[0], nome: 'Hidratação no contraste', regra: 'ADR-282', aba: 'hidratacaocontraste',
    campos: [n('egfr_below', 'tfg_abaixo_de', 'Exige hidratação abaixo de', 'mL/min/1,73 m²', 30, 60, 'decimal')] },
  { chave: 'dose_contraste', tabela: 'contrast_dose_settings', area: AREAS[0], nome: 'Dose do contraste', regra: 'ADR-256', aba: 'dosecontraste',
    campos: [n('iodinated_ml_kg', 'iodado_ml_kg', 'Iodado por peso', 'mL/kg', 0.5, 3, 'decimal'), n('iodinated_max_ml', 'iodado_teto_ml', 'Teto do iodado', 'mL', 30, 200),
      n('gadolinium_ml_kg', 'gadolinio_ml_kg', 'Gadolínio por peso', 'mL/kg', 0.05, 0.5, 'decimal'), n('gadolinium_max_ml', 'gadolinio_teto_ml', 'Teto do gadolínio', 'mL', 5, 40)] },
  { chave: 'termo_contraste', tabela: 'contrast_consent_settings', area: AREAS[0], nome: 'Termo do contraste', regra: 'ADR-254', aba: 'termocontraste',
    campos: [n('validity_months', 'validade_meses', 'Validade do termo', 'meses', 1, 24)] },
  { chave: 'radiologista_contraste', tabela: 'contrast_supervision_settings', area: AREAS[0], nome: 'Radiologista no contraste', regra: 'ADR-269', aba: 'radiologistacontraste',
    campos: [m('modalities', 'modalidades', 'Modalidades que exigem o radiologista', ['tomografia', 'ressonancia'])] },
  { chave: 'jejum_diabetico', tabela: 'diabetic_fasting_settings', area: AREAS[1], nome: 'Diabético no jejum', regra: 'ADR-232', aba: 'jejumdiabetico',
    campos: [h('latest_start', 'hora_limite', 'Hora-limite do exame em jejum', '06:00', '14:00')] },
  { chave: 'jejum_crianca', tabela: 'pediatric_fasting_settings', area: AREAS[1], nome: 'Jejum da criança', regra: 'ADR-274', aba: 'jejumcrianca',
    campos: [n('max_age_years', 'idade_abaixo_de', 'Vale para idade abaixo de', 'anos', 1, 17), h('latest_start', 'hora_limite', 'Hora-limite', '06:00', '14:00')] },
  { chave: 'bario', tabela: 'barium_settings', area: AREAS[1], nome: 'Bário antes de outros exames', regra: 'ADR-264', aba: 'bariotc',
    campos: [n('wait_days', 'dias_espera', 'Espera depois do bário', 'dias', 1, 10), m('modalities', 'modalidades', 'Modalidades afetadas', ['tomografia', 'ultrassom', 'ressonancia'])] },
  { chave: 'plaquetas', tabela: 'platelet_settings', area: AREAS[2], nome: 'Plaquetas antes da biópsia', regra: 'ADR-246', aba: 'plaquetas',
    campos: [n('min_count', 'minimo', 'Plaquetas mínimas', '/mm³', 20000, 150000), n('max_days', 'validade_dias', 'Validade do hemograma', 'dias', 1, 30)] },
  { chave: 'neutropenia', tabela: 'neutropenia_settings', area: AREAS[2], nome: 'Neutropenia no exame', regra: 'ADR-249', aba: 'neutropenia',
    campos: [n('min_count', 'minimo', 'Neutrófilos mínimos', '/mm³', 500, 2000), n('max_days', 'validade_dias', 'Validade do hemograma', 'dias', 1, 14)] },
  { chave: 'glicemia_pet', tabela: 'pet_glucose_settings', area: AREAS[3], nome: 'Glicemia antes do PET-CT', regra: 'ADR-237', aba: 'glicemiapet',
    campos: [n('max_mg_dl', 'maximo', 'Glicemia máxima na chegada', 'mg/dL', 120, 300)] },
  { chave: 'quimio_pet', tabela: 'chemo_pet_settings', area: AREAS[3], nome: 'Quimioterapia antes do PET-CT', regra: 'ADR-251', aba: 'quimiopet',
    campos: [n('min_days', 'dias_minimos', 'Dias depois da última sessão', 'dias', 7, 60)] },
  { chave: 'vacina_pet', tabela: 'pet_vaccine_settings', area: AREAS[3], nome: 'Vacina antes do PET-CT', regra: 'ADR-245', aba: 'vacinapet',
    campos: [n('window_days', 'janela_dias', 'Janela da vacina recente', 'dias', 3, 90)] },
  { chave: 'peso_pet', tabela: 'pet_weight_settings', area: AREAS[3], nome: 'Peso no dia do PET-CT', regra: 'ADR-250', aba: 'pesopet',
    campos: [n('max_variation_pct', 'variacao_pct', 'Variação de peso que alerta', '%', 3, 30)] },
  { chave: 'captacao_pet', tabela: 'pet_uptake_settings', area: AREAS[3], nome: 'Sala de captação do PET', regra: 'ADR-255', aba: 'captacaopet',
    campos: [n('chairs', 'poltronas', 'Poltronas', 'poltronas', 1, 20), n('uptake_minutes', 'repouso_min', 'Repouso depois da injeção', 'min', 30, 120)] },
  { chave: 'radiofarmaco', tabela: 'radiopharm_settings', area: AREAS[3], nome: 'Entrega do radiofármaco', regra: 'ADR-247', aba: 'radiofarmaco',
    campos: [n('usable_hours', 'horas_uso', 'Horas de uso da dose', 'horas', 1, 12)] },
  { chave: 'claustrofobia', tabela: 'claustrophobia_settings', area: AREAS[4], nome: 'Claustrofobia na RM', regra: 'ADR-248', aba: 'claustrofobia',
    campos: [n('anxiolytic_minutes', 'antecedencia_min', 'Antecedência do ansiolítico', 'min', 15, 120)] },
  { chave: 'tatuagem', tabela: 'tattoo_settings', area: AREAS[4], nome: 'Tatuagem recente na RM', regra: 'ADR-267', aba: 'tatuagemrm',
    campos: [n('min_days', 'dias_minimos', 'Dias mínimos depois da tatuagem', 'dias', 7, 90)] },
  { chave: 'protese_mamaria', tabela: 'breast_implant_settings', area: AREAS[4], nome: 'Prótese mamária na mamografia', regra: 'ADR-258', aba: 'protesemamaria',
    campos: [n('extra_minutes', 'minutos_extras', 'Minutos extras', 'min', 5, 40)] },
  { chave: 'radiacao', tabela: 'radiation_settings', area: AREAS[5], nome: 'Dose de radiação acumulada', regra: 'ADR-234', aba: 'radiacaoacum',
    campos: [n('max_exams', 'maximo_exames', 'Máximo de TC e PET-CT na janela', 'exames', 2, 50), n('window_days', 'janela_dias', 'Janela', 'dias', 30, 730)] },
  { chave: 'dosimetro', tabela: 'dosimetry_settings', area: AREAS[5], nome: 'Dosímetro da equipe', regra: 'ADR-281', aba: 'dosimetro',
    campos: [n('annual_limit_msv', 'limite_anual_msv', 'Limite anual', 'mSv', 1, 50, 'decimal'), n('investigation_msv', 'investigacao_msv', 'Nível de investigação mensal', 'mSv', 0.1, 10, 'decimal')] },
  { chave: 'recuperacao', tabela: 'sedation_recovery_settings', area: AREAS[6], nome: 'Recuperação pós-sedação', regra: 'ADR-241', aba: 'recuperacao',
    campos: [n('beds', 'leitos', 'Leitos de recuperação', 'leitos', 1, 50), n('default_minutes', 'minutos_padrao', 'Tempo padrão', 'min', 15, 240)] },
  { chave: 'acesso_venoso', tabela: 'iv_access_settings', area: AREAS[6], nome: 'Acesso venoso difícil', regra: 'ADR-243', aba: 'acessovenoso',
    campos: [n('extra_minutes', 'chegada_antes_min', 'Chegada antecipada', 'min', 5, 60)] },
  { chave: 'dialise', tabela: 'dialysis_exam_settings', area: AREAS[6], nome: 'Paciente em diálise', regra: 'ADR-253', aba: 'dialiseexame',
    campos: [h('shift1_start', 'turno1', 'Início do turno 1'), h('shift2_start', 'turno2', 'Início do turno 2'), h('shift3_start', 'turno3', 'Início do turno 3'),
      n('margin_minutes', 'margem_min', 'Margem antes e depois', 'min', 0, 180)],
    checar: (v) => (v.turno1 < v.turno2 && v.turno2 < v.turno3 ? null : 'Os turnos precisam estar em ordem (1 antes do 2, 2 antes do 3)') },
  { chave: 'repeticao', tabela: 'retake_settings', area: AREAS[7], nome: 'Repetição de imagem', regra: 'ADR-271', aba: 'repeticaoimagem',
    campos: [n('target_percent', 'meta_pct', 'Meta máxima de exames com repetição', '%', 1, 30, 'decimal')] },
  { chave: 'revisao_pares', tabela: 'peer_review_settings', area: AREAS[7], nome: 'Revisão por pares', regra: 'ADR-279', aba: 'revisaopares',
    campos: [n('sample_percent', 'amostra_pct', 'Amostra dos laudos', '%', 1, 20), n('target_percent', 'meta_pct', 'Meta de discordância', '%', 0.5, 30, 'decimal')] },
];

const POR_CHAVE = new Map(LIMITES.map((l) => [l.chave, l]));

/** Regras com valores por preparo, procedimento, convênio ou equipamento: ficam nas abas próprias. */
export const OUTRAS_ABAS = [
  { nome: 'Hora-limite do jejum (por preparo)', aba: 'jejumhora' }, { nome: 'Suspensão de medicamentos (por preparo)', aba: 'suspensaomed' },
  { nome: 'Amamentação (por exame)', aba: 'amamentacao' }, { nome: 'Horário de chegada (por exame)', aba: 'horachegada' },
  { nome: 'Ordem dos exames no dia', aba: 'ordemexames' }, { nome: 'Data da menstruação (janela por exame)', aba: 'janelamenstrual' },
  { nome: 'Cafeína antes do estresse (por exame)', aba: 'cafeinaestresse' }, { nome: 'Angio-TC coronária (FC alvo por exame)', aba: 'angiocoronaria' },
  { nome: 'Peso máximo do equipamento', aba: 'pesoequip' }, { nome: 'Dose do exame (nível de referência)', aba: 'doseexame' },
  { nome: 'Tempo de laudo (meta por modalidade)', aba: 'tempolaudo' }, { nome: 'Validade do pedido médico (por convênio)', aba: 'validadepedido' },
];

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

function lerValor(c: Campo, v: unknown): unknown {
  if (c.tipo === 'hora') {
    if (typeof v !== 'string' || !HORA.test(v)) throw new AppError(422, 'VALOR_INVALIDO', `${c.rotulo}: use HH:MM`, { campo: c.nome });
    if ((c.min && v < c.min) || (c.max && v > c.max)) throw new AppError(422, 'FORA_DA_FAIXA', `${c.rotulo}: de ${c.min} a ${c.max}`, { campo: c.nome });
    return v;
  }
  if (c.tipo === 'modalidades') {
    if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string' || !c.opcoes.includes(x)) || new Set(v).size !== v.length)
      throw new AppError(422, 'VALOR_INVALIDO', `${c.rotulo}: escolha ao menos uma de ${c.opcoes.join(', ')}`, { campo: c.nome });
    return c.opcoes.filter((o) => v.includes(o));
  }
  if (typeof v !== 'number' || !Number.isFinite(v) || (c.tipo === 'inteiro' && !Number.isInteger(v)))
    throw new AppError(422, 'VALOR_INVALIDO', `${c.rotulo}: informe um número${c.tipo === 'inteiro' ? ' inteiro' : ''}`, { campo: c.nome });
  if (v < c.min || v > c.max) throw new AppError(422, 'FORA_DA_FAIXA', `${c.rotulo}: de ${c.min} a ${c.max} ${c.unidade}`, { campo: c.nome, min: c.min, max: c.max });
  return v;
}

function valoresDaLinha(l: Limite, r: any) {
  return Object.fromEntries(l.campos.map((c) => {
    const v = r[c.col];
    return [c.nome, c.tipo === 'hora' ? String(v).slice(0, 5) : c.tipo === 'modalidades' ? v : Number(v)];
  }));
}

function limite(chave: string) {
  const l = POR_CHAVE.get(chave);
  if (!l) throw notFound('Limite clínico');
  return l;
}

export const salvarSchema = z.object({
  valores: z.record(z.string(), z.unknown()),
  motivo: z.string().trim().min(3).max(300).optional(),
}).strict();

export async function listar(db: Db) {
  const itens = [];
  for (const l of LIMITES) {
    const { rows } = await db.query(`SELECT * FROM ${l.tabela} ORDER BY active DESC, created_at DESC LIMIT 6`);
    const ativa = rows.find((r: any) => r.active);
    itens.push({
      chave: l.chave, area: l.area, nome: l.nome, regra: l.regra, aba: l.aba,
      campos: l.campos.map(({ col: _c, ...c }) => c),
      ativa: ativa ? { id: ativa.id, valores: valoresDaLinha(l, ativa), em: ativa.created_at, por: ativa.created_by } : null,
      historico: rows.filter((r: any) => !r.active).slice(0, 5).map((r: any) => ({ id: r.id, valores: valoresDaLinha(l, r), em: r.created_at, por: r.created_by,
        desativada: { em: r.deactivated_at, por: r.deactivated_by } })),
    });
  }
  return { areas: AREAS, itens, resumo: { total: itens.length, ativos: itens.filter((i) => i.ativa).length }, outras_abas: OUTRAS_ABAS };
}

/** Grava os valores: desativa a configuração ativa (se houver) e cria a nova, na mesma transação. */
export async function salvar(db: Db, ctx: Ctx, chave: string, b: z.infer<typeof salvarSchema>) {
  const l = limite(chave);
  const extras = Object.keys(b.valores).filter((k) => !l.campos.some((c) => c.nome === k));
  if (extras.length) throw new AppError(422, 'CAMPO_DESCONHECIDO', `Campos que este limite não tem: ${extras.join(', ')}`);
  const valores: Record<string, any> = {};
  for (const c of l.campos) {
    if (!(c.nome in b.valores)) throw new AppError(422, 'CAMPO_OBRIGATORIO', `${c.rotulo}: obrigatório`, { campo: c.nome });
    valores[c.nome] = lerValor(c, b.valores[c.nome]);
  }
  const erro = l.checar?.(valores);
  if (erro) throw new AppError(422, 'VALOR_INVALIDO', erro);
  const { rows: [antes] } = await db.query(`SELECT * FROM ${l.tabela} WHERE active FOR UPDATE`);
  const anteriores = antes ? valoresDaLinha(l, antes) : null;
  if (anteriores && JSON.stringify(anteriores) === JSON.stringify(valores))
    throw new AppError(409, 'SEM_MUDANCA', 'Os valores são iguais aos que estão em vigor');
  if (antes) await db.query(`UPDATE ${l.tabela} SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [antes.id, ator(ctx)]);
  const cols = l.campos.map((c) => c.col);
  const { rows: [nova] } = await db.query(
    `INSERT INTO ${l.tabela} (tenant_id, ${cols.join(', ')}, created_by) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}, $${cols.length + 2}) RETURNING id`,
    [ctx.tenantId, ...l.campos.map((c) => valores[c.nome]), ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_limit', entityId: nova.id, action: antes ? 'alteracao' : 'criacao', reason: b.motivo,
    diff: { limite: l.chave, tabela: l.tabela, antes: anteriores, depois: valores, substituiu: antes?.id ?? null } });
  return { chave: l.chave, id: nova.id as string, valores, anteriores, ativa: true };
}

/** Desliga o limite: a regra volta a não valer. */
export async function desativar(db: Db, ctx: Ctx, chave: string, motivo?: string) {
  const l = limite(chave);
  const { rows: [antes] } = await db.query(`SELECT * FROM ${l.tabela} WHERE active FOR UPDATE`);
  if (!antes) return { chave: l.chave, ativa: false, ja_desativada: true };
  await db.query(`UPDATE ${l.tabela} SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [antes.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_limit', entityId: antes.id, action: 'desativacao', reason: motivo,
    diff: { limite: l.chave, tabela: l.tabela, antes: valoresDaLinha(l, antes) } });
  return { chave: l.chave, ativa: false };
}
