/**
 * Cuidador e luto (ADR-714).
 *  - Sobrecarga de quem cuida: questionário próprio do Croft (a escala de Zarit pede licença), 8 perguntas sobre as últimas duas
 *    semanas e duas de sim ou não. Total de 0 a 100, maior é mais pesado. Não é instrumento validado: compara a pessoa com ela mesma.
 *  - Vai para a revisão da equipe: sobrecarga alta (60 ou mais), subida de 20 pontos ou mais, medo de machucar alguém ou pedido de ajuda.
 *  - Luto: depois do registro de óbito (ADR-172), a equipe abre o acompanhamento da família com cinco contatos previstos (7 dias, 1, 3
 *    e 6 meses, e 1 ano). Quem liga é uma pessoa: o sistema não manda mensagem sozinho. Sinal de "ideia de morte" exige encaminhamento.
 *  - A família pode recusar. Óbito anulado encerra o acompanhamento e cancela os contatos.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { normalizePhone } from '../lib/format.js';
import { audit } from './audit.js';
import { diaIso, somaDias } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { ALTA: 60, MODERADA: 35, SUBIDA: 20, REAVALIAR_DIAS: 30, OBITO_DIAS: 180, NOVA_TENTATIVA_DIAS: 3 } as const;
export const PARENTESCO = { conjuge: 'Cônjuge', filho: 'Filho(a)', mae: 'Mãe', pai: 'Pai', irmao: 'Irmão(ã)', neto: 'Neto(a)', amigo: 'Amigo(a)', profissional: 'Cuidador profissional', outro: 'Outro' } as const;
export const OPCOES = ['Nunca', 'Raramente', 'Às vezes', 'Muitas vezes', 'Sempre'] as const;
/** `bom`: quanto mais, melhor; nas outras, mais é mais pesado. */
export const PERGUNTAS = [
  { id: 'cansaco', texto: 'Terminei o dia sem forças por causa dos cuidados', bom: false },
  { id: 'sono', texto: 'Dormi mal porque precisei cuidar ou fiquei preocupado(a)', bom: false },
  { id: 'saude', texto: 'Deixei de cuidar da minha própria saúde', bom: false },
  { id: 'vida', texto: 'Abri mão de trabalho, estudo, amigos ou descanso', bom: false },
  { id: 'dinheiro', texto: 'O dinheiro ficou apertado por causa do tratamento', bom: false },
  { id: 'preparo', texto: 'Tive dúvida sobre o que fazer com remédios, curativos ou mal-estar', bom: false },
  { id: 'animo', texto: 'Senti tristeza, irritação ou vontade de largar tudo', bom: false },
  { id: 'rede', texto: 'Tive com quem dividir os cuidados', bom: true },
] as const;
export const SIM_NAO = [{ id: 'medo', texto: 'Tive medo de perder o controle e machucar alguém ou a mim' }, { id: 'ajuda', texto: 'Quero conversar com alguém da equipe sobre isso' }] as const;
const chaves = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const escala = z.number().int().min(0).max(4), texto = (min: number, max: number) => z.string().trim().min(min).max(max), dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const respostas = z.object({ cansaco: escala, sono: escala, saude: escala, vida: escala, dinheiro: escala, preparo: escala, animo: escala, rede: escala, medo: z.boolean(), ajuda: z.boolean() }).strict();
type Respostas = z.infer<typeof respostas>;
export const avaliarSchema = z.object({ prontuario: texto(1, 40), cuidador: texto(3, 120), parentesco: z.enum(chaves(PARENTESCO)), respostas, observacao: texto(2, 1000).optional() }).strict();
export const pacienteSchema = z.object({ prontuario: texto(1, 40) });
export const revisarSchema = z.object({ conduta: texto(3, 1000) }).strict();

export const pontuar = (r: Respostas) => Math.round(PERGUNTAS.reduce((s, p) => s + (p.bom ? 4 - r[p.id] : r[p.id]), 0) / (PERGUNTAS.length * 4) * 100);
export const nivel = (t: number) => (t >= REGRAS.ALTA ? 'alta' : t >= REGRAS.MODERADA ? 'moderada' : 'leve') as 'alta' | 'moderada' | 'leve';
export function motivosDe(r: Respostas, total: number, antes: number | null) {
  const m: string[] = [];
  if (r.medo) m.push('Medo de perder o controle e machucar alguém ou a si');
  if (r.ajuda) m.push('Pediu para conversar com a equipe');
  if (total >= REGRAS.ALTA) m.push(`Sobrecarga alta (${total} de 100)`);
  if (antes !== null && total - antes >= REGRAS.SUBIDA) m.push(`Subiu de ${antes} para ${total}`);
  return m;
}

const SQL = `SELECT c.*, p.name AS paciente, p.medical_record, p.phone_whatsapp AS telefone FROM caregiver_assessments c JOIN patients p ON p.id = c.patient_id`;
const view = (c: any) => ({ id: c.id as string, codigo: c.code as string, em: c.created_at as Date, por: c.created_by as string, paciente: { nome: c.paciente as string, prontuario: c.medical_record as string, telefone: c.telefone as string | null },
  cuidador: { nome: c.caregiver_name as string, parentesco: PARENTESCO[c.relationship as keyof typeof PARENTESCO], parentesco_id: c.relationship as string }, total: c.score as number, nivel: c.level as string, anterior: c.previous_score as number | null,
  respostas: [...PERGUNTAS.map((p) => ({ texto: p.texto as string, resposta: OPCOES[c.answers[p.id]] as string })), ...SIM_NAO.map((p) => ({ texto: p.texto as string, resposta: c.answers[p.id] ? 'Sim' : 'Não' }))],
  observacao: c.note as string | null, motivos: c.reasons as string[], risco: !!c.answers.medo, revisao: c.reviewed_at ? { em: c.reviewed_at as Date, por: c.reviewed_by as string, conduta: c.review_note as string } : null });

export async function painel(db: Db) {
  const { rows } = await db.query(`${SQL} WHERE c.needs_review AND c.reviewed_at IS NULL ORDER BY (c.answers->>'medo')::boolean DESC, c.created_at LIMIT 200`);
  // reavaliar: o último de cada cuidador, moderado ou alto, há mais de 30 dias, com o paciente vivo
  const { rows: re } = await db.query(`${SQL} WHERE c.level <> 'leve' AND c.created_at < now() - interval '${REGRAS.REAVALIAR_DIAS} days' AND c.created_at > now() - interval '180 days'
      AND NOT EXISTS (SELECT 1 FROM caregiver_assessments n WHERE n.patient_id = c.patient_id AND lower(n.caregiver_name) = lower(c.caregiver_name) AND n.created_at > c.created_at)
      AND NOT EXISTS (SELECT 1 FROM patient_deaths d WHERE d.patient_id = c.patient_id AND d.revoked_at IS NULL) ORDER BY c.created_at LIMIT 100`);
  const { rows: [k] } = await db.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE level = 'alta')::int AS alta FROM caregiver_assessments WHERE created_at > now() - interval '30 days'`);
  return { revisar: rows.map(view), reavaliar: re.map(view), resumo: { a_revisar: rows.length, reavaliar: re.length, avaliacoes_30d: k.n as number, alta_30d: k.alta as number },
    formulario: { perguntas: PERGUNTAS.map((p) => ({ id: p.id, texto: p.texto })), sim_nao: SIM_NAO, opcoes: OPCOES, parentesco: PARENTESCO }, regras: REGRAS };
}
async function paciente(db: Db, pront: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE upper(medical_record) = upper($1)`, [pront]); if (!p) throw notFound('Paciente');
  return p;
}
export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const p = await paciente(db, q.prontuario), { rows } = await db.query(`${SQL} WHERE c.patient_id = $1 ORDER BY c.created_at DESC LIMIT 60`, [p.id]), l = rows.map(view), quem = new Map<string, typeof l>();
  for (const x of [...l].reverse()) { const k = x.cuidador.nome.toLowerCase(); quem.set(k, [...(quem.get(k) ?? []), x]); }
  const { rows: resp } = await db.query(`SELECT name, relationship FROM patient_guardians WHERE patient_id = $1 AND active ORDER BY created_at DESC`, [p.id]);
  return { paciente: { nome: p.name as string, prontuario: p.medical_record as string }, avaliacoes: l, responsaveis: resp.map((r: any) => ({ nome: r.name as string, parentesco: (r.relationship in PARENTESCO ? r.relationship : 'outro') as string })),
    series: [...quem.values()].filter((x) => x.length > 1).map((x) => ({ campo: x[x.length - 1].cuidador.nome, ficha: x[x.length - 1].cuidador.parentesco, unidade: '', min: 0, max: 100, coluna: 'Avaliação', pontos: x.map((y) => ({ em: y.em, valor: y.total, codigo: y.codigo })) })) };
}
async function codigo(db: Db, ctx: Ctx, prefixo: 'CUI' | 'LUT') {
  const ano = diaIso(new Date(), ctx.timezone).slice(0, 4);
  const { rows: [n] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `${prefixo.toLowerCase()}_${ano}`]);
  return `${prefixo}-${ano}-${String(n.value).padStart(6, '0')}`;
}
export async function avaliar(db: Db, ctx: Ctx, b: z.infer<typeof avaliarSchema>) {
  const p = await paciente(db, b.prontuario);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('cui:' || $1::text))`, [p.id]);
  const { rows: [a] } = await db.query(`SELECT score FROM caregiver_assessments WHERE patient_id = $1 AND lower(caregiver_name) = lower($2) ORDER BY created_at DESC LIMIT 1`, [p.id, b.cuidador]);
  const total = pontuar(b.respostas), motivos = motivosDe(b.respostas, total, a?.score ?? null);
  const { rows: [c] } = await db.query(`INSERT INTO caregiver_assessments (tenant_id, code, patient_id, caregiver_name, relationship, answers, score, level, previous_score, needs_review, reasons, note, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`, [ctx.tenantId, await codigo(db, ctx, 'CUI'), p.id, b.cuidador, b.parentesco, JSON.stringify(b.respostas), total, nivel(total), a?.score ?? null, motivos.length > 0, motivos, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'caregiver_assessment', entityId: c.id, action: 'avaliacao', newStatus: nivel(total), diff: { total } });
  const { rows: [x] } = await db.query(`${SQL} WHERE c.id = $1`, [c.id]); return view(x);
}
export async function revisar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof revisarSchema>) {
  const { rows: [c] } = await db.query(`SELECT needs_review, reviewed_at FROM caregiver_assessments WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Avaliação');
  if (!c.needs_review) throw new AppError(422, 'SEM_REVISAO', 'Esta avaliação não precisa de revisão');
  if (c.reviewed_at) throw new AppError(409, 'JA_REVISADA', 'Esta avaliação já foi revisada');
  await db.query(`UPDATE caregiver_assessments SET reviewed_at = now(), reviewed_by = $2, review_note = $3 WHERE id = $1`, [id, ator(ctx), b.conduta]);
  await audit(db, ctx, { entity: 'caregiver_assessment', entityId: id, action: 'revisao', newStatus: 'revisada' });
  const { rows: [x] } = await db.query(`${SQL} WHERE c.id = $1`, [id]); return view(x);
}

// ---------------------------------------------------------------- luto
export const CONTATOS = [{ tipo: 'condolencias', nome: 'Condolências', dias: 7 }, { tipo: 'um_mes', nome: '1 mês', dias: 30 }, { tipo: 'tres_meses', nome: '3 meses', dias: 91 }, { tipo: 'seis_meses', nome: '6 meses', dias: 182 }, { tipo: 'um_ano', nome: '1 ano', dias: 365 }] as const;
const NOME_CONTATO: Record<string, string> = { ...Object.fromEntries(CONTATOS.map((c) => [c.tipo, c.nome])), extra: 'Contato extra' };
export const SINAIS = { sono_apetite: 'Sem dormir ou sem comer direito', isolamento: 'Afastou-se das pessoas', culpa: 'Culpa que não passa', rotina: 'Não consegue retomar a rotina', substancias: 'Mais álcool, remédios ou outras drogas',
  sem_apoio: 'Sem ninguém por perto', ideia_morte: 'Falou em morrer ou em não querer viver' } as const;
const { profissional: _p, ...PARENTES } = PARENTESCO;
export const abrirSchema = z.object({ obito_id: z.string().uuid(), recusado: z.boolean().default(false), familiar: texto(3, 120).optional(), parentesco: z.enum(chaves(PARENTES)).optional(),
  telefone: z.string().trim().refine((t) => { const d = t.replace(/\D/g, ''); return d.length >= 10 && d.length <= 13; }, 'Telefone inválido').optional(), nota: texto(2, 500).optional() }).strict()
  .refine((b) => b.recusado || (b.familiar && b.parentesco && b.telefone), 'Informe quem da família será contatado, o parentesco e o telefone');
export const contatoSchema = z.object({ resultado: z.enum(['feito', 'nao_atendeu', 'dispensado']), sinais: z.array(z.enum(chaves(SINAIS))).max(7).default([]), nota: texto(2, 1000).optional(), encaminhamento: texto(3, 500).optional(), nova_data: dia.optional() }).strict()
  .refine((b) => b.resultado !== 'dispensado' || b.nota, 'Diga por que o contato foi dispensado');
export const extraSchema = z.object({ data: dia }).strict();
export const encerrarSchema = z.object({ motivo: z.enum(['concluido', 'encerrado', 'recusado']), nota: texto(2, 500) }).strict();

const LUTO_SQL = `SELECT l.*, private.pii_dec(l.phone_enc) AS fone, p.name AS paciente, p.medical_record, o.death_date::text AS obito FROM bereavement_followups l JOIN patients p ON p.id = l.patient_id JOIN patient_deaths o ON o.id = l.death_id`;
const cView = (c: any, hoje: string) => ({ id: c.id as string, tipo: c.kind as string, nome: NOME_CONTATO[c.kind], previsto: c.due_on as string, situacao: c.status as string, atrasado: c.status === 'previsto' && c.due_on < hoje, tentativas: c.attempts as number,
  sinais: (c.signals as string[]).map((s) => SINAIS[s as keyof typeof SINAIS]), nota: c.note as string | null, encaminhamento: c.referral as string | null, feito: c.done_at ? { em: c.done_at as Date, por: c.done_by as string } : null });
const lView = (l: any) => ({ id: l.id as string, codigo: l.code as string, situacao: l.status as string, paciente: { nome: l.paciente as string, prontuario: l.medical_record as string }, obito: l.obito as string,
  familiar: l.family_name ? { nome: l.family_name as string, parentesco: PARENTESCO[l.relationship as keyof typeof PARENTESCO], telefone: l.fone as string } : null, nota: l.close_note as string | null, aberto: { em: l.created_at as Date, por: l.created_by as string } });

export async function luto(db: Db, ctx: Ctx) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(`${LUTO_SQL} WHERE l.status = 'ativo' ORDER BY (SELECT min(due_on) FROM bereavement_contacts c WHERE c.followup_id = l.id AND c.status = 'previsto') NULLS LAST, l.code LIMIT 300`);
  const { rows: cs } = await db.query(`SELECT * FROM bereavement_contacts WHERE followup_id = ANY($1::uuid[]) ORDER BY due_on, kind`, [rows.map((r: any) => r.id)]);
  const itens = rows.map((r: any) => ({ ...lView(r), contatos: cs.filter((c: any) => c.followup_id === r.id).map((c: any) => cView(c, hoje)) }));
  const { rows: sem } = await db.query(`SELECT o.id, o.death_date::text AS obito, p.id AS pid, p.name, p.medical_record FROM patient_deaths o JOIN patients p ON p.id = o.patient_id
      WHERE o.revoked_at IS NULL AND o.death_date >= $1::date - ${REGRAS.OBITO_DIAS} AND NOT EXISTS (SELECT 1 FROM bereavement_followups l WHERE l.death_id = o.id) ORDER BY o.death_date DESC LIMIT 200`, [hoje]);
  const { rows: gs } = await db.query(`SELECT patient_id, name, relationship, private.pii_dec(phone_enc) AS fone FROM patient_guardians WHERE active AND patient_id = ANY($1::uuid[]) ORDER BY legal_guardian DESC, created_at DESC`, [sem.map((s: any) => s.pid)]);
  const prev = itens.flatMap((i) => i.contatos).filter((c) => c.situacao === 'previsto');
  const { rows: [k] } = await db.query(`SELECT count(*) FILTER (WHERE status = 'feito')::int AS feitos, count(*) FILTER (WHERE referral IS NOT NULL)::int AS enc FROM bereavement_contacts WHERE done_at > now() - interval '365 days'`);
  return { itens, sem_acompanhamento: sem.map((s: any) => { const g = gs.find((x: any) => x.patient_id === s.pid); return { obito_id: s.id as string, obito: s.obito as string, paciente: { nome: s.name as string, prontuario: s.medical_record as string },
      sugestao: g ? { nome: g.name as string, parentesco: (g.relationship in PARENTES ? g.relationship : 'outro') as string, telefone: g.fone as string } : null }; }),
    resumo: { hoje: prev.filter((c) => c.previsto <= hoje).length, atrasados: prev.filter((c) => c.atrasado).length, familias: itens.length, sem_acompanhamento: sem.length, feitos_12m: k.feitos as number, encaminhados_12m: k.enc as number },
    sinais: SINAIS, parentesco: PARENTES, tentativa_dias: REGRAS.NOVA_TENTATIVA_DIAS };
}
export async function verLuto(db: Db, ctx: Ctx, id: string) {
  const { rows: [l] } = await db.query(`${LUTO_SQL} WHERE l.id = $1`, [id]); if (!l) throw notFound('Acompanhamento');
  const { rows: cs } = await db.query(`SELECT * FROM bereavement_contacts WHERE followup_id = $1 ORDER BY due_on, kind`, [id]);
  return { ...lView(l), contatos: cs.map((c: any) => cView(c, diaIso(new Date(), ctx.timezone))) };
}
export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof abrirSchema>) {
  const { rows: [o] } = await db.query(`SELECT id, patient_id, death_date::text AS dia, revoked_at FROM patient_deaths WHERE id = $1 FOR UPDATE`, [b.obito_id]);
  if (!o) throw notFound('Registro de óbito');
  if (o.revoked_at) throw new AppError(409, 'OBITO_ANULADO', 'O registro de óbito foi anulado');
  const { rows: [ja] } = await db.query(`SELECT code FROM bereavement_followups WHERE death_id = $1`, [o.id]); if (ja) throw new AppError(409, 'JA_ABERTO', `O acompanhamento ${ja.code} já existe para este óbito`);
  const code = await codigo(db, ctx, 'LUT'), tel = b.recusado || !b.telefone ? null : normalizePhone(b.telefone), rec = b.recusado;
  const { rows: [l] } = await db.query(`INSERT INTO bereavement_followups (tenant_id, code, patient_id, death_id, family_name, relationship, phone_enc, status, close_note, closed_at, closed_by, created_by)
      VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $7::text IS NULL THEN NULL ELSE private.pii_enc($7::text) END, $8,$9, CASE WHEN $8 = 'recusado' THEN now() END, CASE WHEN $8 = 'recusado' THEN $10 END, $10) RETURNING id`,
    [ctx.tenantId, code, o.patient_id, o.id, rec ? null : b.familiar, rec ? null : b.parentesco, tel, rec ? 'recusado' : 'ativo', rec ? b.nota ?? null : null, ator(ctx)]);
  if (!rec) {
    // aberto tarde: entram os contatos que ainda vêm pela frente e o último que passou fica para hoje
    const hoje = diaIso(new Date(), ctx.timezone), datas = CONTATOS.map((c) => ({ ...c, em: somaDias(o.dia, c.dias) })), prox = datas.filter((c) => c.em >= hoje);
    const passou = datas.filter((c) => c.em < hoje).at(-1), usar = [...(passou ? [{ ...passou, em: hoje }] : []), ...prox];
    for (const c of usar) await db.query(`INSERT INTO bereavement_contacts (tenant_id, followup_id, kind, due_on) VALUES ($1,$2,$3,$4)`, [ctx.tenantId, l.id, c.tipo, c.em]);
  }
  await audit(db, ctx, { entity: 'bereavement_followup', entityId: l.id, action: rec ? 'recusa' : 'abertura', newStatus: rec ? 'recusado' : 'ativo', diff: { codigo: code } });
  return verLuto(db, ctx, l.id);
}
async function ativo(db: Db, id: string) {
  const { rows: [l] } = await db.query(`SELECT id, status FROM bereavement_followups WHERE id = $1 FOR UPDATE`, [id]);
  if (!l) throw notFound('Acompanhamento'); if (l.status !== 'ativo') throw new AppError(409, 'ACOMPANHAMENTO_ENCERRADO', 'O acompanhamento já foi encerrado');
}
export async function registrarContato(db: Db, ctx: Ctx, id: string, b: z.infer<typeof contatoSchema>) {
  const { rows: [c0] } = await db.query(`SELECT followup_id FROM bereavement_contacts WHERE id = $1`, [id]); if (!c0) throw notFound('Contato');
  await ativo(db, c0.followup_id);
  const { rows: [c] } = await db.query(`SELECT status FROM bereavement_contacts WHERE id = $1 FOR UPDATE`, [id]);
  if (c.status !== 'previsto') throw new AppError(409, 'JA_REGISTRADO', 'Este contato já foi registrado');
  const hoje = diaIso(new Date(), ctx.timezone);
  if (b.resultado === 'nao_atendeu') {
    const nova = b.nova_data ?? somaDias(hoje, REGRAS.NOVA_TENTATIVA_DIAS); if (nova < hoje || nova > somaDias(hoje, 90)) throw new AppError(422, 'DATA_INVALIDA', 'A nova tentativa fica entre hoje e 90 dias');
    await db.query(`UPDATE bereavement_contacts SET attempts = attempts + 1, last_attempt_at = now(), due_on = $2 WHERE id = $1`, [id, nova]);
  } else {
    if (b.resultado === 'feito' && b.sinais.includes('ideia_morte') && !b.encaminhamento) throw new AppError(422, 'ENCAMINHAMENTO_OBRIGATORIO', 'Quem fala em morrer precisa de ajuda agora: registre para onde foi encaminhado');
    const feito = b.resultado === 'feito';
    await db.query(`UPDATE bereavement_contacts SET status = $2, signals = $3, note = $4, referral = $5, attempts = attempts + $6, last_attempt_at = CASE WHEN $6 = 1 THEN now() ELSE last_attempt_at END, done_at = now(), done_by = $7 WHERE id = $1`,
      [id, feito ? 'feito' : 'cancelado', feito ? b.sinais : [], b.nota ?? null, feito ? b.encaminhamento ?? null : null, feito ? 1 : 0, ator(ctx)]);
  }
  await audit(db, ctx, { entity: 'bereavement_contact', entityId: id, action: b.resultado, diff: { com_sinais: b.sinais.length > 0, encaminhado: !!b.encaminhamento } });
  const { rows: [r] } = await db.query(`SELECT count(*)::int AS n FROM bereavement_contacts WHERE followup_id = $1 AND status = 'previsto'`, [c0.followup_id]);
  return { ...(await verLuto(db, ctx, c0.followup_id)), restam: r.n as number };
}
export async function extra(db: Db, ctx: Ctx, id: string, b: z.infer<typeof extraSchema>) {
  await ativo(db, id); const hoje = diaIso(new Date(), ctx.timezone);
  if (b.data < hoje || b.data > somaDias(hoje, 730)) throw new AppError(422, 'DATA_INVALIDA', 'Escolha uma data de hoje em diante, em até dois anos');
  const { rows: [c] } = await db.query(`INSERT INTO bereavement_contacts (tenant_id, followup_id, kind, due_on) VALUES ($1,$2,'extra',$3) RETURNING id`, [ctx.tenantId, id, b.data]);
  await audit(db, ctx, { entity: 'bereavement_contact', entityId: c.id, action: 'extra', diff: { data: b.data } });
  return verLuto(db, ctx, id);
}
async function fechar(db: Db, ctx: Ctx, id: string, situacao: string, nota: string) {
  await db.query(`UPDATE bereavement_contacts SET status = 'cancelado', done_at = now(), done_by = $2 WHERE followup_id = $1 AND status = 'previsto'`, [id, ator(ctx)]);
  await db.query(`UPDATE bereavement_followups SET status = $2, close_note = $3, closed_at = now(), closed_by = $4 WHERE id = $1`, [id, situacao, nota, ator(ctx)]);
  await audit(db, ctx, { entity: 'bereavement_followup', entityId: id, action: 'encerramento', oldStatus: 'ativo', newStatus: situacao, reason: nota });
}
export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  await ativo(db, id); await fechar(db, ctx, id, b.motivo, b.nota); return verLuto(db, ctx, id);
}
/** Registro de óbito anulado: ninguém pode ligar para a família por engano. */
export async function aoAnularObito(db: Db, ctx: Ctx, obitoId: string) {
  const { rows } = await db.query(`SELECT id FROM bereavement_followups WHERE death_id = $1 AND status = 'ativo' FOR UPDATE`, [obitoId]);
  for (const r of rows) await fechar(db, ctx, r.id, 'encerrado', 'Registro de óbito anulado');
}
/** Meu dia: contatos com a família até hoje e cuidadores a revisar; o destaque é o que atrasou ou tem risco. $1 = fuso. */
export const MEU_DIA_SQL = `SELECT (a.n + b.n)::int AS n, (a.atraso + b.risco)::int AS extra FROM
  (SELECT count(*) AS n, count(*) FILTER (WHERE due_on < (now() AT TIME ZONE $1)::date) AS atraso FROM bereavement_contacts WHERE status = 'previsto' AND due_on <= (now() AT TIME ZONE $1)::date) a,
  (SELECT count(*) AS n, count(*) FILTER (WHERE (answers->>'medo')::boolean) AS risco FROM caregiver_assessments WHERE needs_review AND reviewed_at IS NULL) b`;
