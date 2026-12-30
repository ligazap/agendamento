/**
 * Feridas e estomias (ADR-702).
 *  - A lesão abre junto com a primeira avaliação. Cada avaliação ou troca guarda medidas, aspecto, curativo, material e a próxima troca.
 *  - A avaliação não se altera: a errada é anulada com motivo e sai do gráfico e dos avisos, mas continua à vista.
 *  - O material sai do estoque na hora. Item controlado não passa por aqui: tem livro próprio (ADR-699).
 *  - A lesão por pressão que surgiu no hospital vira evento de segurança do paciente sozinha.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import * as inv from './inventory.js';
import { unidadeDaOperacao } from './unidades.js';
import { notificarEvento } from './segurancaPaciente.js';

export const FERIDAS = { pressao: 'Lesão por pressão', diabetica: 'Úlcera do pé diabético', venosa: 'Úlcera venosa', arterial: 'Úlcera arterial', cirurgica: 'Ferida cirúrgica', tumoral: 'Ferida tumoral',
  radiodermite: 'Radiodermite', extravasamento: 'Lesão por extravasamento', traumatica: 'Ferida traumática', queimadura: 'Queimadura', outra: 'Outra ferida' } as const;
export const ESTOMIAS = { colostomia: 'Colostomia', ileostomia: 'Ileostomia', urostomia: 'Urostomia', gastrostomia: 'Gastrostomia', jejunostomia: 'Jejunostomia', traqueostomia: 'Traqueostomia', outra_estomia: 'Outra estomia' } as const;
const ESTAGIOS = { '1': 'Estágio 1', '2': 'Estágio 2', '3': 'Estágio 3', '4': 'Estágio 4', nao_classificavel: 'Não classificável', tissular_profunda: 'Tissular profunda' } as const;
const TECIDOS = { fechada: 'Fechada', epitelizacao: 'Epitelização', granulacao: 'Granulação', esfacelo: 'Esfacelo', necrose: 'Necrose' } as const;
const EXSUDATOS = { ausente: 'Ausente', pouco: 'Pouco', moderado: 'Moderado', intenso: 'Intenso' } as const;
const SINAIS = { calor: 'Calor', rubor: 'Vermelhidão em volta', dor_nova: 'Dor nova ou que piorou', pus: 'Secreção purulenta', odor: 'Mau cheiro', edema: 'Inchaço', febre: 'Febre' } as const;
const CORES = { rosada: 'Vermelha ou rosada', palida: 'Pálida', escura: 'Escura ou arroxeada' } as const;
const PELES = { integra: 'Íntegra', eritema: 'Avermelhada', erosao: 'Erosão', ulcerada: 'Ulcerada' } as const;
const FINS = { cicatrizada: 'Cicatrizada', revertida: 'Estomia revertida', alta: 'Alta ou transferência', obito: 'Óbito', engano: 'Registro feito por engano', outro: 'Outro' } as const;
export const OPCOES = { feridas: FERIDAS, estomias: ESTOMIAS, estagios: ESTAGIOS, tecidos: TECIDOS, exsudatos: EXSUDATOS, sinais: SINAIS, cores: CORES, peles: PELES, fins: FINS };

const PIORA_PCT = 20, PARADA_DIAS = 28, FOTO_MAX = 400 * 1024;
const chaves = <T extends Record<string, string>>(o: T) => z.enum(Object.keys(o) as [keyof T & string, ...(keyof T & string)[]]);
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const medida = (max: number) => z.number().min(0).max(max).multipleOf(0.1, 'use no máximo uma casa decimal');
const avaliacaoBase = z.object({
  profissional_id: z.string().uuid(),
  tipo: z.enum(['avaliacao', 'troca']).default('avaliacao'),       // na troca sem medir, só o curativo e a próxima
  comprimento: medida(100).optional(), largura: medida(100).optional(), profundidade: medida(50).optional(),
  estagio: chaves(ESTAGIOS).optional(), tecido: chaves(TECIDOS).optional(), exsudato: chaves(EXSUDATOS).optional(),
  dor: z.number().int().min(0).max(10).optional(),
  sinais: z.array(chaves(SINAIS)).max(7).optional(),
  diametro_mm: z.number().int().min(1).max(150).optional(), altura_mm: z.number().int().min(-30).max(150).optional(),
  cor: chaves(CORES).optional(), pele: chaves(PELES).optional(),
  curativo: z.string().trim().min(2, 'Descreva o curativo ou o dispositivo').max(300),
  materiais: z.array(z.object({ item_id: z.string().uuid(), quantidade: z.number().positive().max(10_000) }).strict()).max(20).default([])
    .refine((m) => new Set(m.map((x) => x.item_id)).size === m.length, 'Há material repetido'),
  proxima_troca: dia.optional(),
  observacao: z.string().trim().max(1000).optional(),
  foto: z.object({ mime: z.enum(['image/jpeg', 'image/png', 'image/webp']), conteudo: z.string().max(700_000).regex(/^[A-Za-z0-9+/]+=*$/, 'arquivo inválido') }).strict().optional(),
}).strict();
export const avaliarSchema = avaliacaoBase;
export const abrirSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  tipo: chaves({ ...FERIDAS, ...ESTOMIAS }),
  local: z.string().trim().min(2).max(120),
  origem: z.enum(['hospital', 'fora']),
  desde: dia,
  dias_troca: z.number().int().min(1).max(60),
  observacao: z.string().trim().max(1000).optional(),
  avaliacao: avaliacaoBase,
}).strict();
export const encerrarSchema = z.object({ motivo: chaves(FINS), data: dia.optional(), observacao: z.string().trim().max(500).optional() }).strict()
  .refine((b) => !['outro', 'engano'].includes(b.motivo) || (b.observacao?.length ?? 0) >= 5, { message: 'Descreva o motivo', path: ['observacao'] });
export const anularSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const listaSchema = z.object({ situacao: z.enum(['abertas', 'encerradas']).default('abertas') }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) }).strict();

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const maisDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const numero = (v: unknown) => (v == null ? null : Number(v));
const TIPOS: Record<string, string> = { ...FERIDAS, ...ESTOMIAS };

/** Escore PUSH (0 a 17): área, exsudato e o pior tecido presente. Quanto menor, mais perto de fechar. */
export function push(area: number, exsudato: keyof typeof EXSUDATOS, tecido: keyof typeof TECIDOS) {
  const a = area === 0 ? 0 : [0.3, 0.7, 1.1, 2.1, 3.1, 4.1, 8.1, 12.1, 24.1].filter((x) => area >= x).length + 1;
  return a + Object.keys(EXSUDATOS).indexOf(exsudato) + Object.keys(TECIDOS).indexOf(tecido);
}

/** Dia da próxima troca de cada lesão aberta: o da última avaliação que vale. Usado também no Meu dia. */
export const PROXIMA_TROCA_SQL = `SELECT w.id, coalesce((SELECT a.next_change_on FROM wound_assessments a WHERE a.wound_id = w.id AND a.voided_at IS NULL ORDER BY a.recorded_at DESC LIMIT 1),
  (w.created_at AT TIME ZONE $1)::date) AS dia FROM wounds w WHERE w.closed_at IS NULL`;

const L_SQL = `SELECT w.*, p.name AS paciente, p.medical_record, e.code AS evento FROM wounds w JOIN patients p ON p.id = w.patient_id LEFT JOIN safety_events e ON e.id = w.safety_event_id`;
const A_SQL = `SELECT a.*, pf.name AS profissional, EXISTS (SELECT 1 FROM wound_photos f WHERE f.assessment_id = a.id) AS tem_foto
  FROM wound_assessments a JOIN professionals pf ON pf.id = a.professional_id`;

const verAvaliacao = (a: any) => ({ id: a.id as string, em: a.recorded_at as Date, tipo: a.kind as string, profissional: a.profissional as string, por: a.recorded_by as string,
  comprimento: numero(a.length_cm), largura: numero(a.width_cm), profundidade: numero(a.depth_cm), area: numero(a.area_cm2), push: a.push_score as number | null, ...a.data,
  curativo: a.dressing as string, materiais: a.materials, proxima_troca: a.next_change_on as string, observacao: a.notes as string | null, tem_foto: a.tem_foto as boolean,
  anulada: a.voided_at ? { em: a.voided_at as Date, por: a.voided_by as string, motivo: a.void_reason as string } : null });
type Avaliacao = ReturnType<typeof verAvaliacao>;

/** Avisos da lesão aberta, a partir das avaliações que valem (da mais nova para a mais antiga). */
function avisos(aberta: boolean, categoria: string, avs: Avaliacao[], hoje: string, tz: string) {
  const out: { codigo: string; texto: string }[] = [];
  if (!aberta) return out;
  const u: any = avs[0];
  if (!u) return [{ codigo: 'sem_avaliacao', texto: 'Sem avaliação que valha' }];
  if (u.proxima_troca <= hoje) out.push(u.proxima_troca < hoje ? { codigo: 'troca_atrasada', texto: `Troca atrasada desde ${u.proxima_troca.split('-').reverse().join('/')}` } : { codigo: 'troca_hoje', texto: 'Troca hoje' });
  // o aspecto vem da última avaliação completa: a troca simples não o informa
  const c: any = avs.find((a) => a.tipo === 'avaliacao');
  if ((c?.sinais?.length ?? 0) >= 2) out.push({ codigo: 'infeccao', texto: `Sinais de infecção: ${c.sinais.map((s: keyof typeof SINAIS) => SINAIS[s].toLowerCase()).join(', ')}` });
  if (c?.cor === 'escura') out.push({ codigo: 'estoma_escuro', texto: 'Estoma escuro: avaliar a circulação agora' });
  if (['erosao', 'ulcerada'].includes(c?.pele)) out.push({ codigo: 'pele', texto: 'Pele em volta da estomia lesionada' });
  if (categoria === 'ferida') {
    const m = avs.filter((a) => a.area != null), d = (a: Avaliacao) => Date.parse(new Date(a.em).toLocaleDateString('sv-SE', { timeZone: tz }));
    if (m.length > 1 && m[0].area! > 0) {
      const cresceu = m[1].area! > 0 ? Math.round((m[0].area! / m[1].area! - 1) * 100) : null;
      if (cresceu == null) out.push({ codigo: 'reabriu', texto: 'A ferida reabriu' });
      else if (cresceu >= PIORA_PCT) out.push({ codigo: 'piora', texto: `A área cresceu ${cresceu}% desde a medida anterior` });
      else {
        const antiga = m.find((a) => (d(m[0]) - d(a)) / 864e5 >= PARADA_DIAS && a.area! > 0);
        if (antiga && m[0].area! > antiga.area! * 0.8) out.push({ codigo: 'parada', texto: `Reduziu menos de 20% em ${Math.round((d(m[0]) - d(antiga)) / 864e5)} dias: rever a conduta` });
      }
    }
  }
  return out;
}
const verLesao = (w: any, avs: Avaliacao[], ctx: Ctx) => {
  const validas = avs.filter((a) => !a.anulada);
  return { id: w.id as string, codigo: w.code as string, paciente: { id: w.patient_id as string, nome: w.paciente as string, prontuario: w.medical_record as string }, categoria: w.category as string, tipo: w.kind as string,
    tipo_nome: TIPOS[w.kind] ?? w.kind, local: w.site as string, origem: w.origin as string, desde: w.opened_on as string, dias_troca: w.change_days as number, observacao: w.notes as string | null, evento: w.evento as string | null,
    registrada_por: w.created_by as string, registrada_em: w.created_at as Date,
    encerrada: w.closed_at ? { em: w.closed_on as string, motivo: FINS[w.close_reason as keyof typeof FINS], observacao: w.close_note as string | null, por: w.closed_by as string } : null,
    proxima_troca: w.closed_at ? null : validas[0]?.proxima_troca ?? null, avisos: avisos(!w.closed_at, w.category, validas, hojeDe(ctx), ctx.timezone) };
};

async function carregar(db: Db, id: string, travar = false) {
  const { rows: [w] } = await db.query(`${L_SQL} WHERE w.id = $1${travar ? ' FOR UPDATE OF w' : ''}`, [id]);
  if (!w) throw notFound('Lesão');
  return w;
}
export async function ver(db: Db, ctx: Ctx, id: string) {
  const w = await carregar(db, id);
  const { rows } = await db.query(`${A_SQL} WHERE a.wound_id = $1 ORDER BY a.recorded_at DESC LIMIT 300`, [id]);
  const avaliacoes = rows.map(verAvaliacao);
  return { ...verLesao(w, avaliacoes, ctx), avaliacoes };
}

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows: ls } = await db.query(`${L_SQL} WHERE w.closed_at IS ${q.situacao === 'abertas' ? '' : 'NOT '}NULL ORDER BY coalesce(w.closed_at, w.created_at) DESC LIMIT 300`);
  const { rows: avs } = await db.query(
    `SELECT x.* FROM unnest($1::uuid[]) AS l(id) CROSS JOIN LATERAL (${A_SQL} WHERE a.wound_id = l.id AND a.voided_at IS NULL ORDER BY a.recorded_at DESC LIMIT 30) x`, [ls.map((l: any) => l.id)]);
  const lesoes = ls.map((w: any) => {
    const m = avs.filter((a: any) => a.wound_id === w.id).map(verAvaliacao);
    const { id: _i, foto: _f, ...ultima } = (m[0] ?? {}) as any;
    return { ...verLesao(w, m, ctx), avaliacoes: m.length, area: m.find((a: Avaliacao) => a.area != null)?.area ?? null, push: m.find((a: Avaliacao) => a.push != null)?.push ?? null, curativo: ultima.curativo ?? null, ultima_em: ultima.em ?? null };
  });
  if (q.situacao === 'abertas') lesoes.sort((a: any, b: any) => String(a.proxima_troca ?? '').localeCompare(String(b.proxima_troca ?? '')));
  const com = (c: string) => lesoes.filter((l: any) => l.avisos.some((a: any) => a.codigo === c)).length;
  return { situacao: q.situacao, hoje: hojeDe(ctx), opcoes: OPCOES, lesoes,
    resumo: { total: lesoes.length, estomias: lesoes.filter((l: any) => l.categoria === 'estomia').length, troca_hoje: com('troca_hoje'), atrasadas: com('troca_atrasada'),
      piora: lesoes.filter((l: any) => l.avisos.some((a: any) => ['piora', 'reabriu', 'parada', 'infeccao', 'estoma_escuro', 'pele'].includes(a.codigo))).length, do_hospital: lesoes.filter((l: any) => l.tipo === 'pressao' && l.origem === 'hospital').length } };
}
/** Tudo de um paciente (a leitura fica registrada nos acessos ao prontuário, ADR-692). */
export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE upper(medical_record) = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows: ls } = await db.query(`${L_SQL} WHERE w.patient_id = $1 ORDER BY w.closed_at IS NOT NULL, w.created_at DESC LIMIT 60`, [p.id]);
  const { rows: avs } = await db.query(`${A_SQL} WHERE a.wound_id = ANY($1::uuid[]) ORDER BY a.recorded_at DESC LIMIT 1000`, [ls.map((l: any) => l.id)]);
  return { paciente: { id: p.id, nome: p.name, prontuario: p.medical_record }, opcoes: OPCOES,
    lesoes: ls.map((w: any) => { const m = avs.filter((a: any) => a.wound_id === w.id).map(verAvaliacao); return { ...verLesao(w, m, ctx), avaliacoes: m }; }) };
}
/** O que pode sair do estoque num curativo: insumo, kit ou medicamento comum. Quimioterápico, OPME e controlado têm caminho próprio. */
const DE_CURATIVO = ['insumo', 'kit', 'medicamento'];
export async function materiais(db: Db) {
  const { rows } = await db.query(`SELECT id, name AS nome, unit AS unidade, (s.saldo - s.reservado)::float AS disponivel FROM inventory_items i CROSS JOIN LATERAL inventory_saldo(i.id) s
    WHERE active AND controlled_list IS NULL AND category::text = ANY($1) AND s.saldo > s.reservado ORDER BY name LIMIT 1000`, [DE_CURATIVO]);
  return { itens: rows };
}

async function gravarAvaliacao(db: Db, ctx: Ctx, w: { id: string; code: string; category: string; kind: string; change_days: number }, b: z.infer<typeof avaliacaoBase>) {
  const erro = (m: string) => { throw new AppError(422, 'AVALIACAO_INCOMPLETA', m); };
  const { rows: [pr] } = await db.query(`SELECT id, name, kind, active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr?.active || !['enfermeiro', 'medico'].includes(pr.kind)) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'A avaliação é de um enfermeiro ou médico ativo');
  const ferida = w.category === 'ferida', area = b.comprimento != null && b.largura != null ? Math.round(b.comprimento * b.largura * 100) / 100 : null;
  if ((b.comprimento == null) !== (b.largura == null)) erro('Informe o comprimento e a largura');
  if (b.tipo === 'avaliacao') {
    if (ferida && (area == null || !b.tecido || !b.exsudato)) erro('Na avaliação da ferida, informe comprimento, largura, tecido e exsudato');
    if (ferida && w.kind === 'pressao' && !b.estagio) erro('Informe o estágio da lesão por pressão');
    if (!ferida && (!b.cor || !b.pele)) erro('Na avaliação da estomia, informe a cor e a pele em volta');
    if (ferida && (area === 0) !== (b.tecido === 'fechada')) erro('Ferida fechada tem medida zero, e só ela');
  }
  const hoje = hojeDe(ctx), proxima = b.proxima_troca ?? maisDias(hoje, w.change_days);
  if (proxima < hoje || proxima > maisDias(hoje, 60)) throw new AppError(422, 'PROXIMA_TROCA_INVALIDA', 'A próxima troca fica entre hoje e 60 dias');
  const data = Object.fromEntries(Object.entries(ferida ? { estagio: w.kind === 'pressao' ? b.estagio : undefined, tecido: b.tecido, exsudato: b.exsudato, dor: b.dor, sinais: b.sinais?.length ? b.sinais : undefined }
    : { diametro_mm: b.diametro_mm, altura_mm: b.altura_mm, cor: b.cor, pele: b.pele, dor: b.dor, sinais: b.sinais?.length ? b.sinais : undefined }).filter(([, v]) => v !== undefined));

  const usados: { item_id: string; nome: string; unidade: string; quantidade: number }[] = [];
  const un = b.materiais.length ? await unidadeDaOperacao(db) : null;   // o material sai da unidade de quem faz o curativo (ADR-729)
  for (const m of [...b.materiais].sort((x, y) => x.item_id.localeCompare(y.item_id))) {   // ordem fixa: duas trocas ao mesmo tempo não se travam
    const { rows: [i] } = await db.query(`SELECT id, name, unit, category::text AS category, controlled_list FROM inventory_items WHERE id = $1 FOR UPDATE`, [m.item_id]);
    if (!i) throw notFound('Item do estoque');
    if (i.controlled_list) throw new AppError(422, 'ITEM_CONTROLADO', `${i.name} é controlado: registre a saída em Medicamentos controlados`);
    if (!DE_CURATIVO.includes(i.category)) throw new AppError(422, 'ITEM_NAO_E_MATERIAL', `${i.name} não é material de curativo`);
    const { livre } = await inv.saldoDoItem(db, i.id, un!.id);
    if (livre < m.quantidade) throw new AppError(409, 'ESTOQUE_INSUFICIENTE', `${i.name}: só há ${Math.max(0, livre)} ${i.unit} livre(s)`);
    await inv.saida(db, ctx, i.id, m.quantidade, `Curativo ${w.code}`, un!.id);
    usados.push({ item_id: i.id, nome: i.name, unidade: i.unit, quantidade: m.quantidade });
  }
  const { rows: [a] } = await db.query(
    `INSERT INTO wound_assessments (tenant_id, wound_id, kind, length_cm, width_cm, depth_cm, push_score, data, dressing, materials, next_change_on, notes, professional_id, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.tenantId, w.id, b.tipo, ferida ? b.comprimento ?? null : null, ferida ? b.largura ?? null : null, ferida ? b.profundidade ?? null : null,
     ferida && area != null && b.exsudato && b.tecido ? push(area, b.exsudato, b.tecido) : null, JSON.stringify(data), b.curativo, JSON.stringify(usados), proxima, b.observacao || null, pr.id, ator(ctx)]);
  if (b.foto) {
    const buf = Buffer.from(b.foto.conteudo, 'base64'), h = buf.subarray(0, 12);
    const vale = b.foto.mime === 'image/jpeg' ? h[0] === 0xff && h[1] === 0xd8 : b.foto.mime === 'image/png' ? h.subarray(1, 4).toString() === 'PNG' : h.subarray(0, 4).toString() === 'RIFF' && h.subarray(8, 12).toString() === 'WEBP';
    if (buf.length > FOTO_MAX) throw new AppError(413, 'FOTO_GRANDE', 'A foto passa de 400 KB: tire de novo ou reduza');
    if (buf.length < 100 || !vale) throw new AppError(400, 'ARQUIVO_INVALIDO', 'O arquivo não é uma imagem válida');
    await db.query(`INSERT INTO wound_photos (tenant_id, assessment_id, mime, content, sha256, created_by) VALUES ($1,$2,$3,$4,$5,$6)`,
      [ctx.tenantId, a.id, b.foto.mime, buf, createHash('sha256').update(buf).digest('hex'), ator(ctx)]);
  }
  await audit(db, ctx, { entity: 'wound', entityId: w.id, action: b.tipo === 'troca' ? 'curativo_troca' : 'ferida_avaliacao', diff: { codigo: w.code, avaliacao_id: a.id, area, materiais: usados.length || undefined, foto: !!b.foto, proxima_troca: proxima } });
  return a.id as string;
}

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof abrirSchema>) {
  const hoje = hojeDe(ctx);
  if (b.desde > hoje) throw new AppError(422, 'DATA_FUTURA', 'A lesão não pode ter começado no futuro');
  if (b.avaliacao.tipo !== 'avaliacao') throw new AppError(422, 'AVALIACAO_INCOMPLETA', 'A lesão nova começa por uma avaliação completa');
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE upper(medical_record) = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const ano = hoje.slice(0, 4), categoria = b.tipo in FERIDAS ? 'ferida' : 'estomia';
  const { rows: [k] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
    ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `fer_${ano}`]);
  const codigo = `FER-${ano}-${String(k.value).padStart(6, '0')}`;
  let evento: any = null;
  if (b.tipo === 'pressao' && b.origem === 'hospital') {
    if (!b.avaliacao.estagio) throw new AppError(422, 'AVALIACAO_INCOMPLETA', 'Informe o estágio da lesão por pressão');
    const inicio = b.desde === hoje ? new Date() : (await db.query(`SELECT ($1::date + time '12:00') AT TIME ZONE $2 AS em`, [b.desde, ctx.timezone])).rows[0].em;
    evento = await notificarEvento(db, ctx, { ocorrido_em: new Date(inicio).toISOString(), local: b.local, categoria: 'lesao_pressao', tipo: 'evento_adverso', dano: ['1', '2'].includes(b.avaliacao.estagio) ? 'leve' : 'moderado',
      descricao: `Lesão por pressão surgida no hospital (${ESTAGIOS[b.avaliacao.estagio].toLowerCase()}, ${b.local}). Registro ${codigo}.` }, p.id);
  }
  const { rows: [w] } = await db.query(
    `INSERT INTO wounds (tenant_id, code, patient_id, category, kind, site, origin, opened_on, change_days, notes, safety_event_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [ctx.tenantId, codigo, p.id, categoria, b.tipo, b.local, b.origem, b.desde, b.dias_troca, b.observacao || null, evento?.id ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'wound', entityId: w.id, action: 'ferida_abertura', newStatus: 'aberta', diff: { codigo, tipo: b.tipo, local: b.local, origem: b.origem, evento: evento?.codigo } });
  await gravarAvaliacao(db, ctx, w, b.avaliacao);
  return ver(db, ctx, w.id);
}
const aberta = (w: any) => { if (w.closed_at) throw new AppError(409, 'LESAO_ENCERRADA', `${w.code} está encerrada`); };
export async function avaliar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof avaliarSchema>) {
  const w = await carregar(db, id, true); aberta(w);
  await gravarAvaliacao(db, ctx, w, b);
  return ver(db, ctx, id);
}
export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const w = await carregar(db, id, true); aberta(w);
  const data = b.data ?? hojeDe(ctx);
  if (data > hojeDe(ctx) || data < w.opened_on) throw new AppError(422, 'DATA_INVALIDA', 'A data fica entre o início da lesão e hoje');
  if ((b.motivo === 'cicatrizada' && w.category !== 'ferida') || (b.motivo === 'revertida' && w.category !== 'estomia')) throw new AppError(422, 'MOTIVO_INVALIDO', 'Ferida cicatriza; estomia é revertida');
  await db.query(`UPDATE wounds SET closed_on = $2, close_reason = $3, close_note = $4, closed_by = $5, closed_at = now() WHERE id = $1`, [id, data, b.motivo, b.observacao || null, ator(ctx)]);
  await audit(db, ctx, { entity: 'wound', entityId: id, action: 'ferida_encerramento', newStatus: 'encerrada', reason: b.observacao, diff: { codigo: w.code, motivo: b.motivo, data } });
  return ver(db, ctx, id);
}
export async function anular(db: Db, ctx: Ctx, avaliacaoId: string, b: z.infer<typeof anularSchema>) {
  const { rows: [a] } = await db.query(`SELECT wound_id, voided_at FROM wound_assessments WHERE id = $1`, [avaliacaoId]);
  if (!a) throw notFound('Avaliação');
  aberta(await carregar(db, a.wound_id, true));
  const { rowCount } = await db.query(`UPDATE wound_assessments SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1 AND voided_at IS NULL`, [avaliacaoId, ator(ctx), b.motivo]);
  if (!rowCount) throw new AppError(409, 'JA_ANULADA', 'Esta avaliação já foi anulada');
  await audit(db, ctx, { entity: 'wound', entityId: a.wound_id, action: 'ferida_avaliacao_anulada', reason: b.motivo, diff: { avaliacao_id: avaliacaoId } });
  return ver(db, ctx, a.wound_id);
}
export async function foto(db: Db, avaliacaoId: string) {
  const { rows: [f] } = await db.query(`SELECT mime, content FROM wound_photos WHERE assessment_id = $1`, [avaliacaoId]);
  if (!f) throw new AppError(404, 'SEM_FOTO', 'Esta avaliação não tem foto');
  return { mime: f.mime as string, conteudo: f.content as Buffer };
}
