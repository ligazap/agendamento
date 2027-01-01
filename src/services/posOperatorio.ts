/**
 * Acompanhamento depois da cirurgia (ADR-731).
 *  - Cada cirurgia realizada pede contatos da enfermagem: nos primeiros dias em casa, com 10 e com 30 dias, e com 90 quando há implante
 *    (o prazo da vigilância da infecção do sítio cirúrgico). A lista sai da agenda e da alta do leito: nada é gerado antes.
 *  - Um contato por vez: o de casa dá lugar ao dos 10 ou 30 dias. Internado, falecido e quem operou de novo não entram.
 *  - As respostas dão o sinal de alarme e o prazo da conduta. O sistema separa quem precisa de avaliação; não faz diagnóstico.
 *  - Suspeita de infecção pode virar notificação à CCIH na hora de registrar a conduta. Quem confirma é a CCIH.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { notificarIras } from './ccih.js';
import { hojeEm } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { TENTATIVAS: 3, FEBRE: 38, DOR: 7, URGENTE_H: 1, MODERADO_H: 24 } as const;
export const MARCOS = { casa: 'Primeiros dias em casa', d10: '10 dias', d30: '30 dias', d90: '90 dias, com implante' } as const;
export const FERIDA = { vermelhidao: 'Vermelha em volta', calor: 'Quente ou inchada', secrecao: 'Saindo líquido claro', pus: 'Saindo pus', aberta: 'Abriu ou soltou pontos', sangramento: 'Sangrando sem parar' } as const;
export const GERAL = { falta_ar: 'Falta de ar', dor_peito: 'Dor no peito', perna: 'Perna inchada ou com dor na panturrilha', confusao: 'Confusão ou sonolência fora do comum', sem_urinar: 'Não consegue urinar', vomito: 'Vomitando ou sem conseguir comer' } as const;
export const ORIENTACOES = { curativo: 'Sabe cuidar do curativo', remedios: 'Está tomando os remédios como foi orientado', retorno: 'Sabe a data do retorno e para onde ligar' } as const;
const ORIENTADO = { curativo: 'cuidado com o curativo', remedios: 'uso dos remédios', retorno: 'data do retorno e telefone' } as const;
const DRENO = ['nao_tem', 'bem', 'problema'] as const, FORA = ['nao', 'pronto_atendimento', 'internado'] as const;
const chaves = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const unicos = <T extends string>(l: T[]) => new Set(l).size === l.length;
const nota = z.string().trim().min(2).max(1000), marco = z.enum(chaves(MARCOS));
export const respostasSchema = z.object({
  temperatura: z.number().min(34).max(43).optional(), dor: z.number().int().min(0).max(10),
  ferida: z.array(z.enum(chaves(FERIDA))).max(6).refine(unicos, 'item repetido'), geral: z.array(z.enum(chaves(GERAL))).max(6).refine(unicos, 'item repetido'),
  dreno: z.enum(DRENO), antibiotico: z.boolean(), outro_servico: z.enum(FORA),
  orientacoes: z.object({ curativo: z.boolean(), remedios: z.boolean(), retorno: z.boolean() }).strict(),
}).strict();
export const registrarSchema = z.discriminatedUnion('resultado', [
  z.object({ marco, resultado: z.literal('falou'), com: z.enum(['paciente', 'cuidador']), respostas: respostasSchema, nota: nota.optional() }).strict(),
  z.object({ marco, resultado: z.literal('nao_atendeu'), nota: nota.optional() }).strict(),
  z.object({ marco, resultado: z.literal('sem_contato'), nota: nota.optional() }).strict(),
  z.object({ marco, resultado: z.literal('dispensada'), nota }).strict(),
]);
export const condutaSchema = z.object({ desfecho: z.enum(['orientado', 'consulta_antecipada', 'pronto_atendimento', 'internacao', 'sem_contato']), nota: z.string().trim().min(3).max(1000), notificar_ccih: z.boolean().default(false) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) }).strict();

type Respostas = z.infer<typeof respostasSchema>;
export function classificar(r: Respostas) {
  const f = new Set<string>(r.ferida), urg: string[] = [], mod: string[] = [], tem = (k: keyof typeof GERAL) => (r.geral as string[]).includes(k), febre = (r.temperatura ?? 0) >= REGRAS.FEBRE;
  if (febre) urg.push(`febre de ${String(r.temperatura).replace('.', ',')} °C`);
  for (const k of ['aberta', 'sangramento'] as const) if (f.has(k)) urg.push(`ferida: ${FERIDA[k].toLowerCase()}`);
  for (const k of ['falta_ar', 'dor_peito', 'perna', 'confusao', 'sem_urinar'] as const) if (tem(k)) urg.push(GERAL[k].toLowerCase());
  for (const k of ['pus', 'vermelhidao', 'calor'] as const) if (f.has(k)) mod.push(`ferida: ${FERIDA[k].toLowerCase()}`);
  if (r.dor >= REGRAS.DOR) mod.push(`dor ${r.dor} de 10`);
  if (tem('vomito')) mod.push(GERAL.vomito.toLowerCase());
  if (r.dreno === 'problema') mod.push('problema no dreno');
  if (r.antibiotico) mod.push('está usando antibiótico por causa da ferida');
  if (r.outro_servico !== 'nao') mod.push(r.outro_servico === 'internado' ? 'ficou internado em outro hospital' : 'procurou pronto atendimento');
  const infeccao = f.has('pus') || f.has('aberta') || r.antibiotico || (f.has('vermelhidao') && f.has('calor')) || (febre && f.size > 0);
  return { severidade: urg.length ? 'urgente' as const : mod.length ? 'moderado' as const : 'sem_alarme' as const, motivos: [...urg, ...mod], infeccao };
}

/** Cirurgia realizada, com o dia em que o paciente foi para casa: a alta do leito ou o fim do atendimento. */
const CIRURGIA = `SELECT s.id, a.id AS appointment_id, a.patient_id, a.protocol, a.branch_id, coalesce(a.started_at, a.start_at) AS dia0, s.laterality, a.procedure_id, a.professional_id,
    coalesce((SELECT max(l.created_at) FROM bed_reservations br JOIN audit_logs l ON l.entity = 'bed_reservation' AND l.entity_id = br.id::text AND l.action = 'liberacao' AND l.old_status = 'ocupado' WHERE br.appointment_id = a.id), a.finished_at, a.end_at) AS casa_em,
    (s.opme_required OR EXISTS (SELECT 1 FROM surgical_implants i JOIN surgical_notes n ON n.id = i.note_id WHERE i.surgery_id = s.id AND n.cancelled_at IS NULL)) AS implante
  FROM surgeries s JOIN appointments a ON a.id = s.appointment_id WHERE a.status = 'realizado' AND in_branch(a.branch_id)`;
/** Os contatos de cada cirurgia: quando abre, até quando é no prazo e quando sai da lista. */
const CONTATOS = `SELECT c.*, m.marco, m.ordem, m.de, m.ate, m.sai FROM (${CIRURGIA}) c CROSS JOIN LATERAL (VALUES
    ('casa', 1, c.casa_em + interval '1 day', c.casa_em + interval '3 days', c.casa_em + interval '7 days'),
    ('d10', 2, c.dia0 + interval '8 days', c.dia0 + interval '14 days', c.dia0 + interval '20 days'),
    ('d30', 3, c.dia0 + interval '28 days', c.dia0 + interval '35 days', c.dia0 + interval '45 days'),
    ('d90', 4, c.dia0 + interval '88 days', c.dia0 + interval '97 days', c.dia0 + interval '110 days')) m(marco, ordem, de, ate, sai)
  WHERE (m.marco <> 'd90' OR c.implante)
    AND NOT EXISTS (SELECT 1 FROM patient_deaths d WHERE d.patient_id = c.patient_id AND d.revoked_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM appointments n WHERE n.patient_id = c.patient_id AND n.type = 'cirurgia' AND n.status = 'realizado' AND n.start_at > c.dia0 AND n.start_at < m.de AND n.id <> c.appointment_id)`;
const INTERNADO = `EXISTS (SELECT 1 FROM bed_reservations br JOIN appointments i ON i.id = br.appointment_id WHERE br.status = 'ocupado' AND i.patient_id = k.patient_id)`;
/** Em aberto: dentro do prazo de saída, sem registro final, paciente em casa e sem um contato mais novo já aberto. */
const ABERTO = `k.sai > now() AND k.de - (CASE WHEN k.marco = 'casa' THEN interval '1 day' ELSE interval '0' END) <= now() AND NOT ${INTERNADO}
  AND NOT EXISTS (SELECT 1 FROM postop_calls p WHERE p.surgery_id = k.id AND p.milestone = k.marco AND p.result <> 'nao_atendeu')
  AND NOT (k.marco = 'casa' AND (now() BETWEEN k.dia0 + interval '8 days' AND k.dia0 + interval '20 days' OR now() BETWEEN k.dia0 + interval '28 days' AND k.dia0 + interval '45 days'))`;
const SQL = `SELECT k.*, p.name, p.medical_record, p.phone_whatsapp, pr.name AS procedimento, pf.name AS cirurgiao,
    (SELECT count(*)::int FROM postop_calls t WHERE t.surgery_id = k.id AND t.milestone = k.marco AND t.result = 'nao_atendeu') AS tentativas,
    (SELECT max(t.created_at) FROM postop_calls t WHERE t.surgery_id = k.id AND t.milestone = k.marco) AS ultima
  FROM (${CONTATOS}) k JOIN patients p ON p.id = k.patient_id JOIN procedures pr ON pr.id = k.procedure_id LEFT JOIN professionals pf ON pf.id = k.professional_id`;
const DIA_MS = 864e5;
const view = (k: any) => { const agora = Date.now(); return { id: k.id as string, atendimento: k.protocol as string, marco: k.marco as keyof typeof MARCOS, marco_nome: MARCOS[k.marco as keyof typeof MARCOS],
  paciente: { nome: k.name as string, prontuario: k.medical_record as string, telefone: k.phone_whatsapp as string | null }, procedimento: k.procedimento as string, lateralidade: k.laterality as string | null, cirurgiao: k.cirurgiao as string | null,
  cirurgia_em: k.dia0 as Date, casa_em: k.casa_em as Date, dias: Math.floor((agora - +new Date(k.dia0)) / DIA_MS), implante: k.implante as boolean, ligar_de: k.de as Date, ligar_ate: k.ate as Date, tentativas: k.tentativas as number, ultima_tentativa: k.ultima as Date | null,
  situacao: (agora < +new Date(k.de) ? 'aguardar' : agora > +new Date(k.ate) ? 'atrasada' : 'ligar') as 'aguardar' | 'ligar' | 'atrasada' }; };

const CHAMADA = `SELECT c.*, a.protocol, coalesce(a.started_at, a.start_at) AS dia0, p.name, p.medical_record, p.phone_whatsapp, pr.name AS procedimento, ic.code AS caso, ic.status AS caso_status
  FROM postop_calls c JOIN surgeries s ON s.id = c.surgery_id JOIN appointments a ON a.id = s.appointment_id JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN infection_cases ic ON ic.id = c.infection_case_id WHERE in_branch(a.branch_id)`;
const chamadaView = (c: any) => ({ id: c.id as string, em: c.created_at as Date, por: c.created_by as string, marco: c.milestone as keyof typeof MARCOS, marco_nome: MARCOS[c.milestone as keyof typeof MARCOS], resultado: c.result as string, com: c.spoke_with as string | null,
  paciente: { nome: c.name as string, prontuario: c.medical_record as string, telefone: c.phone_whatsapp as string | null }, procedimento: c.procedimento as string, cirurgia_em: c.dia0 as Date, severidade: c.severity as string | null, motivos: c.alarm_reasons as string[], infeccao: c.infection_suspect as boolean,
  prazo: c.due_at as Date | null, atrasada: !!c.due_at && !c.handled_at && +new Date(c.due_at) < Date.now(), nota: c.note as string | null,
  orientar: c.answers ? Object.entries(ORIENTADO).filter(([o]) => c.answers.orientacoes[o] === false).map(([, t]) => t) : [],
  conduta: c.handled_at ? { em: c.handled_at as Date, por: c.handled_by as string, desfecho: c.outcome as string, nota: c.outcome_note as string, ccih: c.caso ? { codigo: c.caso as string, situacao: c.caso_status as string } : null } : null });

export async function painel(db: Db) {
  const { rows } = await db.query(`${SQL} WHERE ${ABERTO} ORDER BY k.ate LIMIT 300`), l = rows.map(view), peso = { atrasada: 0, ligar: 1, aguardar: 2 };
  l.sort((x, y) => peso[x.situacao] - peso[y.situacao] || +new Date(x.ligar_ate) - +new Date(y.ligar_ate));
  const { rows: al } = await db.query(`${CHAMADA} AND c.due_at IS NOT NULL AND c.handled_at IS NULL ORDER BY c.due_at LIMIT 100`);
  const { rows: h } = await db.query(`${CHAMADA} AND c.result <> 'nao_atendeu' AND c.created_at > now() - interval '30 days' ORDER BY c.created_at DESC LIMIT 100`);
  // vigilância: cirurgias com os 30 dias já fechados (operadas entre 45 e 135 dias atrás). A conta não muda mais, salvo pela CCIH.
  const { rows: [v] } = await db.query(`SELECT count(*)::int AS cirurgias, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM postop_calls c WHERE c.surgery_id = x.id AND c.milestone = 'd30' AND c.result = 'falou'))::int AS contatadas,
      count(*) FILTER (WHERE i.st = 2)::int AS confirmadas, count(*) FILTER (WHERE i.st = 1)::int AS investigando
    FROM (${CIRURGIA}) x CROSS JOIN LATERAL (SELECT coalesce(max(CASE c.status WHEN 'confirmada' THEN 2 WHEN 'investigacao' THEN 1 ELSE 0 END), 0) AS st FROM infection_cases c
        WHERE c.patient_id = x.patient_id AND c.site = 'sitio_cirurgico' AND c.onset_on BETWEEN x.dia0::date AND x.dia0::date + CASE WHEN x.implante THEN 90 ELSE 30 END) i
   WHERE x.dia0 BETWEEN now() - interval '135 days' AND now() - interval '45 days'`);
  const n = (s: string) => l.filter((x) => x.situacao === s).length;
  return { pendentes: l, alertas: al.map(chamadaView), feitas: h.map(chamadaView), resumo: { ligar: n('ligar'), atrasadas: n('atrasada'), aguardar: n('aguardar'), alertas: al.length },
    vigilancia: { ...(v as { cirurgias: number; contatadas: number; confirmadas: number; investigando: number }), taxa_pct: v.cirurgias ? Math.round((v.confirmadas / v.cirurgias) * 1000) / 10 : null },
    formulario: { ferida: FERIDA, geral: GERAL, orientacoes: ORIENTACOES }, regras: REGRAS };
}
export async function registrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof registrarSchema>) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('pop:' || $1::text))`, [id]);
  if (!(await db.query(`SELECT 1 FROM surgeries WHERE id = $1`, [id])).rowCount) throw notFound('Cirurgia');
  if ((await db.query(`SELECT 1 FROM postop_calls WHERE surgery_id = $1 AND milestone = $2 AND result <> 'nao_atendeu'`, [id, b.marco])).rowCount) throw new AppError(409, 'JA_REGISTRADO', 'Este contato já foi registrado');
  const { rows: [k] } = await db.query(`${SQL} WHERE k.id = $1 AND k.marco = $2 AND ${ABERTO}`, [id, b.marco]);
  if (!k) throw new AppError(422, 'SEM_CONTATO_PREVISTO', 'Este contato não está aberto: ainda não chegou o dia, já passou, ou o paciente está internado');
  if (b.resultado === 'sem_contato' && k.tentativas < REGRAS.TENTATIVAS) throw new AppError(422, 'POUCAS_TENTATIVAS', `Tente pelo menos ${REGRAS.TENTATIVAS} vezes antes de desistir (${k.tentativas} até agora)`);
  const c = b.resultado === 'falou' ? classificar(b.respostas) : null, horas = c?.severidade === 'urgente' ? REGRAS.URGENTE_H : c?.severidade === 'moderado' ? REGRAS.MODERADO_H : null;
  const { rows: [r] } = await db.query(`INSERT INTO postop_calls (tenant_id, surgery_id, milestone, result, spoke_with, answers, severity, alarm_reasons, infection_suspect, due_at, readmitted_elsewhere, note, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + make_interval(hours => $10), $11,$12,$13) RETURNING id, due_at`,
    [ctx.tenantId, id, b.marco, b.resultado, b.resultado === 'falou' ? b.com : null, b.resultado === 'falou' ? JSON.stringify(b.respostas) : null, c?.severidade ?? null, c?.motivos ?? [], c?.infeccao ?? false, horas,
     b.resultado === 'falou' && b.respostas.outro_servico === 'internado', b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'postop_call', entityId: r.id, action: b.resultado, diff: { cirurgia: id, contato: b.marco, alarme: c?.severidade ?? null } });
  return { id: r.id as string, resultado: b.resultado, tentativas: k.tentativas + (b.resultado === 'nao_atendeu' ? 1 : 0), alarme: c && horas ? { severidade: c.severidade, motivos: c.motivos, infeccao: c.infeccao, prazo: r.due_at as Date } : null };
}
export async function conduta(db: Db, ctx: Ctx, id: string, b: z.infer<typeof condutaSchema>) {
  const { rows: [c] } = await db.query(`${CHAMADA} AND c.id = $1 FOR UPDATE OF c`, [id]);
  if (!c) throw notFound('Contato');
  if (!c.due_at) throw new AppError(422, 'SEM_ALARME', 'Este contato não teve sinal de alarme');
  if (c.handled_at) throw new AppError(409, 'JA_TRATADO', 'A conduta deste contato já foi registrada');
  if (b.notificar_ccih && !c.infection_suspect) throw new AppError(422, 'SEM_SUSPEITA', 'As respostas não apontam infecção da ferida. Se há outro motivo, notifique pela tela da CCIH');
  const caso = b.notificar_ccih ? await notificarIras(db, ctx, { atendimento: c.protocol, sitio: 'sitio_cirurgico', dispositivo: 'nenhum', inicio: hojeEm(ctx.timezone), resistencia: 'nenhuma',
    descricao: `Suspeita no contato pós-operatório (${MARCOS[c.milestone as keyof typeof MARCOS].toLowerCase()}): ${c.alarm_reasons.join('; ')}. ${b.nota}`.slice(0, 2000) }) : null;
  await db.query(`UPDATE postop_calls SET handled_at = now(), handled_by = $2, outcome = $3, outcome_note = $4, infection_case_id = $5 WHERE id = $1`, [id, ator(ctx), b.desfecho, b.nota, caso?.id ?? null]);
  await audit(db, ctx, { entity: 'postop_call', entityId: id, action: 'conduta', newStatus: b.desfecho, diff: { ccih: caso?.codigo ?? null } });
  return chamadaView((await db.query(`${CHAMADA} AND c.id = $1`, [id])).rows[0]);
}
/** No prontuário: o contato em aberto e os últimos registrados. */
export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: ab } = await db.query(`${SQL} WHERE upper(p.medical_record) = upper($1) AND ${ABERTO} ORDER BY k.de`, [q.prontuario]);
  const { rows: ch } = await db.query(`${CHAMADA} AND upper(p.medical_record) = upper($1) AND c.result <> 'nao_atendeu' ORDER BY c.created_at DESC LIMIT 6`, [q.prontuario]);
  return { abertos: ab.map(view), contatos: ch.map(chamadaView) };
}
/** Meu dia: contatos na janela e alarmes sem conduta; o destaque é o que passou do prazo. */
export const MEU_DIA_SQL = `SELECT (SELECT count(*) FROM (${CONTATOS}) k WHERE ${ABERTO} AND k.de <= now())::int + (SELECT count(*) FROM (${CHAMADA} AND c.due_at IS NOT NULL AND c.handled_at IS NULL) x)::int AS n,
  (SELECT count(*) FROM (${CONTATOS}) k WHERE ${ABERTO} AND k.ate < now())::int + (SELECT count(*) FROM (${CHAMADA} AND c.due_at < now() AND c.handled_at IS NULL) x)::int AS extra`;
