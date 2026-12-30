/**
 * Dimensionamento da enfermagem (ADR-726).
 *  - Classificação diária de cada internado pela escala de Fugulin: nove áreas, de 1 a 4. A soma dá a categoria do cuidado.
 *    Criança menor de 6 anos entra, no mínimo, como cuidado intermediário.
 *  - Horas de enfermagem por paciente e parte de enfermeiros do Parecer Normativo Cofen 1/2024, que o administrador pode ajustar.
 *    Com cuidados diferentes na unidade, vale a parte de enfermeiros da categoria com mais horas.
 *  - Compara a equipe que a unidade pede com quem está na escala de plantão (ADR-088) nas próximas 24 horas.
 *  - Quadro: horas por dia × 7 ÷ jornada semanal, mais a cobertura de férias e faltas.
 *  - Só apoia a decisão: não vale para pronto-socorro, ambulatório ou centro cirúrgico, que têm outro método.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso, somaDias } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const CATEGORIAS = { minimo: 'Mínimo', intermediario: 'Intermediário', alta_dependencia: 'Alta dependência', semi_intensivo: 'Semi-intensivo', intensivo: 'Intensivo' } as const;
type Cat = keyof typeof CATEGORIAS;
const ORDEM = Object.keys(CATEGORIAS) as Cat[];
export const PADRAO = { horas: [4, 6, 10, 10, 18], enfermeiros: [33, 33, 36, 42, 52], jornada: 36, seguranca: 15 };
/** As nove áreas, com a descrição de 1 a 4. */
export const AREAS = [
  { nome: 'Estado mental', niveis: ['Orientado no tempo e no espaço', 'Períodos de desorientação', 'Períodos de inconsciência', 'Inconsciente'] },
  { nome: 'Oxigenação', niveis: ['Não depende de oxigênio', 'Máscara ou cateter às vezes', 'Máscara ou cateter o tempo todo', 'Ventilação mecânica'] },
  { nome: 'Sinais vitais', niveis: ['A cada 8 horas', 'A cada 6 horas', 'A cada 4 horas', 'A cada 2 horas ou menos'] },
  { nome: 'Movimento', niveis: ['Move todo o corpo', 'Movimento limitado', 'Dificuldade para mover; muda de posição com ajuda', 'Não se move; muda de posição pela enfermagem'] },
  { nome: 'Andar', niveis: ['Anda sozinho', 'Anda com ajuda', 'Cadeira de rodas', 'Restrito ao leito'] },
  { nome: 'Alimentação', niveis: ['Come sozinho', 'Pela boca, com ajuda', 'Por sonda', 'Por cateter central'] },
  { nome: 'Cuidado corporal', niveis: ['Sozinho', 'Ajuda no banho de chuveiro ou na higiene oral', 'Banho de chuveiro e higiene oral feitos pela enfermagem', 'Banho no leito e higiene oral pela enfermagem'] },
  { nome: 'Eliminações', niveis: ['Sozinho', 'Vaso sanitário com ajuda', 'Comadre ou no leito', 'No leito, com sonda para controle da urina'] },
  { nome: 'Medicação', niveis: ['Via oral ou intramuscular', 'Na veia, às vezes', 'Na veia o tempo todo ou por sonda', 'Droga para manter a pressão'] },
] as const;
export const categoriaDe = (total: number): Cat => (total <= 14 ? 'minimo' : total <= 20 ? 'intermediario' : total <= 26 ? 'alta_dependencia' : total <= 31 ? 'semi_intensivo' : 'intensivo');

const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
export const classificarSchema = z.object({ prontuario: texto(1, 40), notas: z.array(z.number().int().min(1).max(4)).length(9), enfermeiro: texto(3, 160) }).strict();
export const configSchema = z.object({ horas: z.array(z.number().min(0.5).max(24).multipleOf(0.1)).length(5), enfermeiros: z.array(z.number().int().min(1).max(100)).length(5), jornada: z.number().int().min(12).max(44), seguranca: z.number().int().min(0).max(50) }).strict();
export const unidadeSchema = z.object({ unidade: texto(1, 120), setor_id: z.string().uuid().nullable() }).strict();
export const historicoSchema = z.object({ unidade: texto(1, 120), dias: z.coerce.number().int().min(7).max(90).default(30) });

const r1 = (v: number) => Math.round(v * 10) / 10, teto = (v: number) => Math.ceil(Math.round(v * 1000) / 1000);
async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT to_json(hours) AS hours, to_json(nurse_pct) AS nurse_pct, week_hours, safety_pct, updated_by, updated_at FROM nursing_staffing_settings`);
  return { horas: (c?.hours ?? PADRAO.horas) as number[], enfermeiros: (c?.nurse_pct ?? PADRAO.enfermeiros) as number[], jornada: (c?.week_hours ?? PADRAO.jornada) as number, seguranca: (c?.safety_pct ?? PADRAO.seguranca) as number, alterado: c ? { em: c.updated_at as Date, por: c.updated_by as string } : null };
}
type Config = Awaited<ReturnType<typeof config>>;
/** Horas do dia e a equipe que precisa estar na unidade ao mesmo tempo, com as horas divididas por igual nas 24. */
export function equipe(cats: Cat[], c: Pick<Config, 'horas' | 'enfermeiros'>) {
  const porCat = ORDEM.map((k, i) => ({ k, i, horas: cats.filter((x) => x === k).length * c.horas[i] })), horas = r1(porCat.reduce((t, x) => t + x.horas, 0));
  if (!horas) return { horas: 0, total: 0, enfermeiros: 0, tecnicos: 0, enfermeiros_pct: 0 };
  // no empate, a categoria mais grave
  const maior = [...porCat].reverse().reduce((a, b) => (b.horas > a.horas ? b : a)), pct = c.enfermeiros[maior.i], total = teto(horas / 24), enfermeiros = Math.max(1, teto((total * pct) / 100));
  return { horas, total: Math.max(total, enfermeiros), enfermeiros, tecnicos: Math.max(total - enfermeiros, 0), enfermeiros_pct: pct };
}
const SEM_UNIDADE = 'Sem unidade';
const idade = (nasc: string | null, hoje: string) => (nasc ? Number(hoje.slice(0, 4)) - Number(nasc.slice(0, 4)) - (hoje.slice(5) < nasc.slice(5) ? 1 : 0) : null);
// $1 = hoje. Vale a última classificação da internação, de hoje ou de ontem
const INTERNADOS = `SELECT DISTINCT ON (a.patient_id) a.patient_id, a.id AS appointment_id, b.code AS leito, coalesce(nullif(btrim(b.unit), ''), '${SEM_UNIDADE}') AS unidade, p.name, p.medical_record, p.birth_date::text AS nascimento, c.category, c.total, to_json(c.scores) AS scores, c.classified_on, c.nurse
  FROM bed_reservations br JOIN appointments a ON a.id = br.appointment_id JOIN beds b ON b.id = br.bed_id JOIN patients p ON p.id = a.patient_id
  LEFT JOIN LATERAL (SELECT * FROM nursing_classifications n WHERE n.appointment_id = a.id ORDER BY n.classified_on DESC, n.created_at DESC LIMIT 1) c ON true
  WHERE br.status = 'ocupado' AND br.period @> now() ORDER BY a.patient_id, lower(br.period) DESC`;
const ENF = `p.kind = 'enfermeiro'`, TEC = `p.kind IN ('tecnico_enfermagem', 'auxiliar_enfermagem', 'tecnico_de_enfermagem', 'auxiliar_de_enfermagem')`;

export async function painel(db: Db, ctx: Ctx) {
  const hoje = diaIso(new Date(), ctx.timezone), c = await config(db);
  const { rows: ps } = await db.query(INTERNADOS);
  const { rows: us } = await db.query(`SELECT u.unidade, s.sector_id, d.name AS setor FROM (SELECT DISTINCT coalesce(nullif(btrim(unit), ''), '${SEM_UNIDADE}') AS unidade FROM beds WHERE active) u LEFT JOIN nursing_unit_sectors s ON s.unit = u.unidade LEFT JOIN duty_sectors d ON d.id = s.sector_id ORDER BY 1`);
  const { rows: setores } = await db.query(`SELECT id, name AS nome FROM duty_sectors WHERE active ORDER BY name`);
  const { rows: pl } = await db.query(`SELECT d.sector_id, greatest(d.starts_at, now()) AS de, least(d.ends_at, now() + interval '24 hours') AS ate, ${ENF} AS enf, p.name FROM duty_shifts d JOIN professionals p ON p.id = d.professional_id WHERE d.status IN ('escalado', 'realizado') AND d.ends_at > now() AND d.starts_at < now() + interval '24 hours' AND (${ENF} OR ${TEC})`);
  const agora = Date.now(), fim = agora + 864e5;
  const unidades = [...new Set([...us.map((u: any) => u.unidade as string), ...ps.map((p: any) => p.unidade as string)])].map((nome) => {
    const u = us.find((x: any) => x.unidade === nome) as any, dela = ps.filter((p: any) => p.unidade === nome).sort((a: any, b: any) => a.leito.localeCompare(b.leito, 'pt-BR', { numeric: true }));
    const pacientes = dela.map((p: any) => { const vale = p.classified_on && p.classified_on >= somaDias(hoje, -1); return { nome: p.name as string, prontuario: p.medical_record as string, leito: p.leito as string, menor_de_6: (idade(p.nascimento, hoje) ?? 99) < 6, situacao: (p.classified_on === hoje ? 'hoje' : vale ? 'ontem' : 'sem') as 'hoje' | 'ontem' | 'sem',
      categoria: vale ? (p.category as Cat) : null, categoria_nome: vale ? CATEGORIAS[p.category as Cat] : null, pontos: p.total as number | null, notas: p.scores as number[] | null, enfermeiro: p.nurse as string | null, em: p.classified_on as string | null }; });
    const cats = pacientes.flatMap((p) => (p.categoria ? [p.categoria] : [])), precisa = equipe(cats, c);
    // as próximas 24 horas, cortadas onde alguém entra ou sai
    const meus = u?.sector_id ? pl.filter((x: any) => x.sector_id === u.sector_id).map((x: any) => ({ de: +new Date(x.de), ate: +new Date(x.ate), enf: x.enf as boolean, nome: x.name as string })) : [];
    const cortes = [...new Set([agora, fim, ...meus.flatMap((m) => [m.de, m.ate])].filter((t) => t >= agora && t <= fim))].sort((a, b) => a - b), turnos: { de: Date; ate: Date; enfermeiros: number; tecnicos: number; faltam_enfermeiros: number; faltam_tecnicos: number; quem: string[] }[] = [];
    if (u?.sector_id) for (let i = 0; i < cortes.length - 1; i++) {
      if (cortes[i + 1] - cortes[i] < 60_000) continue;
      const aqui = meus.filter((m) => m.de <= cortes[i] + 1000 && m.ate >= cortes[i + 1] - 1000), enf = aqui.filter((m) => m.enf).length, tec = aqui.length - enf, fe = Math.max(precisa.enfermeiros - enf, 0);
      // enfermeiro a mais cobre técnico; o contrário não
      turnos.push({ de: new Date(cortes[i]), ate: new Date(cortes[i + 1]), enfermeiros: enf, tecnicos: tec, faltam_enfermeiros: fe, faltam_tecnicos: Math.max(precisa.tecnicos - tec - Math.max(enf - precisa.enfermeiros, 0), 0), quem: aqui.map((m) => m.nome).sort() });
    }
    return { unidade: nome, setor: u?.sector_id ? { id: u.sector_id as string, nome: u.setor as string } : null, pacientes, categorias: ORDEM.map((k) => ({ categoria: k, nome: CATEGORIAS[k], n: cats.filter((x) => x === k).length })), sem_classificar: pacientes.filter((p) => p.situacao === 'sem').length, de_ontem: pacientes.filter((p) => p.situacao === 'ontem').length, precisa, turnos, falta: turnos.some((t) => t.faltam_enfermeiros + t.faltam_tecnicos > 0) };
  });
  return { hoje, unidades, resumo: { internados: ps.length, sem_classificar: unidades.reduce((t, u) => t + u.sem_classificar, 0), de_ontem: unidades.reduce((t, u) => t + u.de_ontem, 0), com_falta: unidades.filter((u) => u.falta).length, horas: r1(unidades.reduce((t, u) => t + u.precisa.horas, 0)) }, config: c, padrao: PADRAO, setores: setores as { id: string; nome: string }[], areas: AREAS, categorias: CATEGORIAS };
}

export async function classificar(db: Db, ctx: Ctx, b: z.infer<typeof classificarSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(INTERNADOS), p = rows.find((x: any) => x.medical_record.toUpperCase() === b.prontuario.toUpperCase());
  if (!p) { if (!(await db.query(`SELECT 1 FROM patients WHERE upper(medical_record) = upper($1)`, [b.prontuario])).rowCount) throw notFound('Paciente'); throw new AppError(422, 'SEM_INTERNACAO', 'O paciente não está internado (sem leito ocupado agora)'); }
  const total = b.notas.reduce((x, y) => x + y, 0), pela = categoriaDe(total), menor = (idade(p.nascimento, hoje) ?? 99) < 6, categoria: Cat = menor && pela === 'minimo' ? 'intermediario' : pela;
  const { rows: [n] } = await db.query(`INSERT INTO nursing_classifications (tenant_id, patient_id, appointment_id, unit, bed, classified_on, scores, total, category, nurse, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, [ctx.tenantId, p.patient_id, p.appointment_id, p.unidade, p.leito, hoje, b.notas, total, categoria, b.enfermeiro, ator(ctx)]);
  await audit(db, ctx, { entity: 'nursing_classification', entityId: n.id, action: 'classificacao', newStatus: categoria, diff: { prontuario: p.medical_record, leito: p.leito, pontos: total } });
  return { id: n.id as string, pontos: total, categoria, categoria_nome: CATEGORIAS[categoria], pela_idade: categoria !== pela, unidade: p.unidade as string };
}
export async function configurar(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const antes = await config(db);
  await db.query(`INSERT INTO nursing_staffing_settings (tenant_id, hours, nurse_pct, week_hours, safety_pct, updated_by) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id) DO UPDATE SET hours = $2, nurse_pct = $3, week_hours = $4, safety_pct = $5, updated_by = $6, updated_at = now()`, [ctx.tenantId, b.horas, b.enfermeiros, b.jornada, b.seguranca, ator(ctx)]);
  await audit(db, ctx, { entity: 'nursing_staffing_settings', entityId: ctx.tenantId, action: 'configuracao', diff: { antes: { horas: antes.horas, enfermeiros: antes.enfermeiros, jornada: antes.jornada, seguranca: antes.seguranca }, depois: b } });
  return config(db);
}
export async function ligarUnidade(db: Db, ctx: Ctx, b: z.infer<typeof unidadeSchema>) {
  if (!(await db.query(`SELECT 1 FROM beds WHERE active AND coalesce(nullif(btrim(unit), ''), '${SEM_UNIDADE}') = $1 LIMIT 1`, [b.unidade])).rowCount) throw notFound('Unidade');
  if (b.setor_id && !(await db.query(`SELECT 1 FROM duty_sectors WHERE id = $1 AND active`, [b.setor_id])).rowCount) throw notFound('Setor da escala');
  await db.query(`INSERT INTO nursing_unit_sectors (tenant_id, unit, sector_id, updated_by) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, unit) DO UPDATE SET sector_id = $3, updated_by = $4, updated_at = now()`, [ctx.tenantId, b.unidade, b.setor_id, ator(ctx)]);
  await audit(db, ctx, { entity: 'nursing_staffing_settings', entityId: ctx.tenantId, action: 'unidade', diff: b });
  return painel(db, ctx);
}
/** Dia a dia da unidade: horas que os pacientes pediram, horas escaladas e o quadro que essa média pede. */
export async function historico(db: Db, ctx: Ctx, q: z.infer<typeof historicoSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone), de = somaDias(hoje, -(q.dias - 1)), c = await config(db);
  const { rows } = await db.query(`SELECT x.classified_on AS dia, array_agg(x.category) AS cats FROM (SELECT DISTINCT ON (n.classified_on, n.patient_id) n.classified_on, n.category FROM nursing_classifications n WHERE n.unit = $1 AND n.classified_on BETWEEN $2 AND $3 ORDER BY n.classified_on, n.patient_id, n.created_at DESC) x GROUP BY 1 ORDER BY 1 DESC`, [q.unidade, de, hoje]);
  const { rows: es } = await db.query(`SELECT d.duty_date AS dia, sum(extract(epoch FROM d.ends_at - d.starts_at) / 3600)::float AS horas FROM duty_shifts d JOIN professionals p ON p.id = d.professional_id JOIN nursing_unit_sectors s ON s.sector_id = d.sector_id WHERE s.unit = $1 AND d.duty_date BETWEEN $2 AND $3 AND d.status IN ('escalado', 'realizado') AND (${ENF} OR ${TEC}) GROUP BY 1`, [q.unidade, de, hoje]);
  const dias = rows.map((r: any) => { const e = equipe(r.cats, c), h = es.find((x: any) => x.dia === r.dia)?.horas as number | undefined; return { dia: r.dia as string, pacientes: r.cats.length as number, horas: e.horas, escaladas: h === undefined ? null : r1(h), cobertura_pct: h === undefined ? null : Math.round((h / e.horas) * 100), categorias: ORDEM.map((k) => ({ nome: CATEGORIAS[k], n: r.cats.filter((x: Cat) => x === k).length })).filter((x) => x.n) }; });
  const media = dias.length ? r1(dias.reduce((t, d) => t + d.horas, 0) / dias.length) : 0;
  const cats = rows.flatMap((r: any) => r.cats as Cat[]), pct = cats.length ? equipe(cats, c).enfermeiros_pct : 0, pessoas = teto(((media * 7) / c.jornada) * (1 + c.seguranca / 100)), enf = pessoas ? Math.max(1, teto((pessoas * pct) / 100)) : 0;
  return { unidade: q.unidade, de, ate: hoje, dias, media_horas: media, quadro: { total: pessoas, enfermeiros: enf, tecnicos: pessoas - enf, enfermeiros_pct: pct, jornada: c.jornada, seguranca: c.seguranca } };
}
/** Meu dia: internados sem classificação de hoje nem de ontem. $1 = fuso. */
export const MEU_DIA_SQL = `SELECT count(*) FILTER (WHERE y.classified_on IS DISTINCT FROM (now() AT TIME ZONE $1)::date)::int AS n, count(*) FILTER (WHERE y.classified_on IS NULL OR y.classified_on < (now() AT TIME ZONE $1)::date - 1)::int AS extra FROM (${INTERNADOS}) y`;
