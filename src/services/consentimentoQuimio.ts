/**
 * Consentimento para quimioterapia (ADR-122).
 *  - O termo sai do protocolo: drogas ativas, intenção (curativa, adjuvante, neoadjuvante ou paliativa), ciclos
 *    previstos, riscos gerais e de cada classe de droga reconhecida pelo nome (antraciclina, alquilante, taxano,
 *    platina, fluoropirimidina, irinotecano, gencitabina, alcaloide da vinca, anti-HER2, antiangiogênico,
 *    imunoterapia, metotrexato, bleomicina, etoposídeo), as alternativas e o direito de revogar.
 *  - Texto congelado com hash; médico (nome e CRM) congelado; o banco trava o emitido.
 *  - Assinatura: eletrônica, pelo fluxo da ADR-091 (link pelo WhatsApp ou portal, com a data de nascimento), ou em papel,
 *    registrada pela equipe com o nome de quem assinou, o vínculo e a testemunha.
 *  - Um consentimento ativo por paciente e protocolo. Pendente pode ser cancelado (cancela o link); assinado só se revoga.
 *  - Prescrição de QT: antes do 1º ciclo do protocolo (nenhuma prescrição validada), exige o consentimento assinado;
 *    revogado impede qualquer ciclo.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { cancelar as cancelarAssinatura, situacaoDoPedido, solicitarTexto } from './assinatura.js';
import { ESTILO_IMPRESSO } from './atestados.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
export const TITULO = 'Consentimento para quimioterapia';

export const INTENCOES = {
  curativa: 'curativa: tratar a doença com o objetivo de cura',
  adjuvante: 'adjuvante: depois da cirurgia, para diminuir a chance de a doença voltar',
  neoadjuvante: 'neoadjuvante: antes da cirurgia, para diminuir o tumor',
  paliativa: 'paliativa: controlar a doença e os sintomas e melhorar a qualidade de vida, sem expectativa de cura',
} as const;

export const RISCOS_GERAIS = [
  'Queda da imunidade, com risco de infecção grave: com febre de 37,8 °C ou mais, devo procurar o hospital na hora',
  'Anemia, cansaço e risco de sangramento pela queda das células do sangue',
  'Náusea, vômitos, perda de apetite, feridas na boca e alteração do intestino',
  'Queda de cabelo, em geral temporária',
  'Lesão da pele e da veia se o remédio vazar no local da infusão (extravasamento)',
  'Efeitos sobre a fertilidade e risco ao bebê: devo evitar gravidez durante o tratamento',
  'Reação alérgica durante a infusão',
];
/** classe → [padrão do nome da droga, riscos] */
export const CLASSES: [string, RegExp, string[]][] = [
  ['antraciclina', /doxorrubicina|epirrubicina|daunorrubicina|idarrubicina/i, ['Lesão do coração (cardiotoxicidade), que depende da dose acumulada', 'Urina avermelhada nos primeiros dias']],
  ['alquilante', /ciclofosfamida|ifosfamida/i, ['Cistite com sangue na urina', 'Infertilidade e menopausa precoce', 'Raramente, outro câncer anos depois (leucemia)']],
  ['taxano', /paclitaxel|docetaxel|cabazitaxel/i, ['Formigamento e dormência nas mãos e nos pés (neuropatia)', 'Dores musculares e nas articulações', 'Inchaço e alteração das unhas']],
  ['platina', /cisplatina|carboplatina|oxaliplatina/i, ['Lesão dos rins e alteração dos sais do sangue', 'Perda auditiva e zumbido', 'Formigamento nas mãos e nos pés, pior com o frio (oxaliplatina)']],
  ['fluoropirimidina', /fluorouracil|5-?fu\b|capecitabina/i, ['Feridas na boca e diarreia', 'Vermelhidão, dor e descamação das palmas e plantas (síndrome mão-pé)']],
  ['irinotecano', /irinotecano/i, ['Diarreia intensa, que pode começar dias depois da aplicação']],
  ['gencitabina', /gencitabina/i, ['Febre e sintomas de gripe no dia da aplicação', 'Raramente, inflamação do pulmão']],
  ['vinca', /vincristina|vinorelbina|vinblastina/i, ['Formigamento nas mãos e nos pés e intestino preso']],
  ['anti_her2', /trastuzumabe|pertuzumabe/i, ['Diminuição da força do coração: farei ecocardiogramas durante o tratamento']],
  ['antiangiogenico', /bevacizumabe|ramucirumabe/i, ['Pressão alta, perda de proteína na urina, sangramentos e dificuldade de cicatrização']],
  ['imunoterapia', /pembrolizumabe|nivolumabe|atezolizumabe|durvalumabe|ipilimumabe/i, ['Inflamações do próprio corpo (tireoide, intestino, pulmão, fígado, pele), que podem surgir a qualquer momento']],
  ['metotrexato', /metotrexato/i, ['Feridas na boca e lesão dos rins e do fígado']],
  ['bleomicina', /bleomicina/i, ['Lesão do pulmão (fibrose)']],
  ['etoposideo', /etopos[ií]deo/i, ['Queda de pressão durante a infusão']],
];

export function riscosDas(drogas: string[]) {
  const espec = CLASSES.filter(([, re]) => drogas.some((d) => re.test(d)))
    .map(([classe, re, riscos]) => ({ classe, drogas: drogas.filter((d) => re.test(d)), riscos }));
  return [{ classe: 'geral', drogas: [] as string[], riscos: RISCOS_GERAIS }, ...espec];
}

export const emitirSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  protocolo: z.string().trim().min(1).max(40),
  medico_id: z.string().uuid(),
  intencao: z.enum(Object.keys(INTENCOES) as [keyof typeof INTENCOES]),
  ciclos_previstos: z.number().int().min(1).max(99).optional(),
  riscos_extras: z.array(z.string().trim().min(5).max(200)).max(10).default([]),
  alternativas: z.string().trim().min(5).max(1000),
  canal: z.enum(['eletronico', 'papel']),
  enviar_link: z.boolean().default(true),
}).strict();
export const papelSchema = z.object({
  nome: z.string().trim().min(3).max(100), vinculo: z.enum(['titular', 'responsavel_legal']), testemunha: z.string().trim().min(3).max(100),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(500) }).strict();
export const listaSchema = z.object({ situacao: z.enum(['pendentes', 'assinados', 'todos']).default('todos') });
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

const C_SQL = `SELECT c.*, p.name AS paciente, p.medical_record, tp.code AS protocolo, tp.name AS protocolo_nome,
    s.status AS s_status, s.blocked_at AS s_blocked, s.expires_at AS s_expires, s.signed_at AS s_signed_at, s.signer_name AS s_nome, s.signer_role AS s_vinculo,
    s.signer_channel AS s_canal, s.refused_at AS s_refused, s.refuse_reason AS s_motivo, s.code AS s_code
  FROM chemo_consents c JOIN patients p ON p.id = c.patient_id JOIN therapy_protocols tp ON tp.id = c.protocol_id
  LEFT JOIN signature_requests s ON s.id = c.signature_request_id`;

type Situacao = 'aguardando_assinatura' | 'assinado' | 'recusado' | 'revogado' | 'cancelado';
function situacao(c: any): Situacao {
  if (c.cancelled_at) return 'cancelado';
  if (c.revoked_at) return 'revogado';
  if (c.channel === 'papel') return c.paper_signed_at ? 'assinado' : 'aguardando_assinatura';
  return c.s_status === 'assinado' ? 'assinado' : c.s_status === 'recusado' ? 'recusado' : c.s_status === 'cancelado' ? 'cancelado' : 'aguardando_assinatura';
}

const view = (c: any, completo = false) => {
  const sit = situacao(c);
  const assinatura = c.channel === 'papel'
    ? (c.paper_signed_at ? { em: c.paper_signed_at as Date, nome: c.paper_signer_name as string, vinculo: c.paper_signer_role as string, canal: 'papel', testemunha: c.paper_witness as string, registrado_por: c.paper_registered_by as string } : null)
    : (c.s_signed_at ? { em: c.s_signed_at as Date, nome: c.s_nome as string, vinculo: c.s_vinculo as string, canal: c.s_canal as string } : null);
  return {
    id: c.id as string, codigo: c.code as string, situacao: sit, canal: c.channel as 'eletronico' | 'papel',
    paciente: { id: c.patient_id as string, nome: c.paciente as string, prontuario: c.medical_record as string },
    protocolo: { id: c.protocol_id as string, codigo: c.protocolo as string, nome: c.protocolo_nome as string },
    medico: { nome: c.physician_name as string, conselho: c.physician_council as string },
    intencao: c.intent as keyof typeof INTENCOES, ciclos_previstos: c.planned_cycles as number | null, drogas: c.drugs as string[],
    assinatura, documento_assinatura: c.signature_request_id ? { id: c.signature_request_id as string, codigo: c.s_code as string,
      vencido: c.s_status === 'pendente' && (!!c.s_blocked || new Date(c.s_expires).getTime() < Date.now()) } : null,
    recusa: c.s_refused ? { em: c.s_refused as Date, motivo: c.s_motivo as string } : null,
    revogacao: c.revoked_at ? { em: c.revoked_at as Date, por: c.revoked_by as string, motivo: c.revoke_reason as string } : null,
    cancelamento: c.cancelled_at ? { em: c.cancelled_at as Date, por: c.cancelled_by as string, motivo: c.cancel_reason as string } : null,
    emitido: { em: c.issued_at as Date, por: c.issued_by as string },
    ...(completo ? { riscos: c.risks as ReturnType<typeof riscosDas>, alternativas: c.alternatives as string, texto: c.content as string, hash: c.content_sha256 as string } : {}),
  };
};
export type Consentimento = ReturnType<typeof view>;

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `tcq_${ano}`]);
  return `TCQ-${ano}-${String(c.value).padStart(6, '0')}`;
}

async function carregar(db: Db, id: string, lock = false) {
  if (lock) await db.query(`SELECT id FROM chemo_consents WHERE id = $1 FOR UPDATE`, [id]);
  const { rows: [c] } = await db.query(`${C_SQL} WHERE c.id = $1`, [id]);
  if (!c) throw notFound('Consentimento');
  return c;
}
export async function ver(db: Db, _ctx: Ctx, id: string) { return view(await carregar(db, id), true); }

const brData = (d: string) => d.split('-').reverse().join('/');

export async function emitir(db: Db, ctx: Ctx, b: z.infer<typeof emitirSchema>, baseUrl: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const { rows: [tp] } = await db.query(`SELECT id, code, name FROM therapy_protocols WHERE upper(code) = upper($1)`, [b.protocolo]);
  if (!tp) throw new AppError(404, 'PROTOCOLO_NAO_ENCONTRADO', `Protocolo ${b.protocolo} não encontrado`);
  const { rows: drogas } = await db.query(`SELECT drug FROM protocol_drugs WHERE protocol_id = $1 AND active ORDER BY position, drug`, [tp.id]);
  if (!drogas.length) throw new AppError(422, 'PROTOCOLO_SEM_DROGAS', `O protocolo ${tp.code} não tem drogas cadastradas`);
  const { rows: [m] } = await db.query(`SELECT name, kind, active, council FROM professionals WHERE id = $1`, [b.medico_id]);
  if (!m?.active || m.kind !== 'medico') throw new AppError(422, 'MEDICO_INVALIDO', 'O consentimento é explicado e emitido por um médico ativo');
  if (!m.council) throw new AppError(422, 'SEM_CONSELHO', `Cadastre o CRM de ${m.name} (Cadastro → Profissionais) antes de emitir o consentimento`);

  await db.query(`SELECT pg_advisory_xact_lock(hashtext('tcq:' || $1 || ':' || $2))`, [p.id, tp.id]);
  const { rows: ativos } = await db.query(`${C_SQL} WHERE c.patient_id = $1 AND c.protocol_id = $2 AND c.cancelled_at IS NULL AND c.revoked_at IS NULL`, [p.id, tp.id]);
  const ativo = ativos.find((c: any) => ['aguardando_assinatura', 'assinado'].includes(situacao(c)));
  if (ativo) throw new AppError(409, 'CONSENTIMENTO_EXISTENTE', `O paciente já tem o consentimento ${ativo.code} (${situacao(ativo).replace('_', ' ')}) para o protocolo ${tp.code}`);

  const nomes = drogas.map((d: any) => d.drug as string);
  const riscos = riscosDas(nomes);
  if (b.riscos_extras.length) riscos.push({ classe: 'medico', drogas: [], riscos: b.riscos_extras });
  const { rows: [t] } = await db.query(`SELECT name FROM tenants WHERE id = $1`, [ctx.tenantId]);
  const texto = [
    `Eu, ${p.name}, prontuário ${p.medical_record}, declaro que o(a) médico(a) ${m.name} (${m.council}) me explicou o tratamento proposto: `
      + `quimioterapia pelo protocolo ${tp.code} (${tp.name}), com ${nomes.join(', ')}${b.ciclos_previstos ? `, previsto em ${b.ciclos_previstos} ciclo(s)` : ''}.`,
    `Intenção do tratamento: ${INTENCOES[b.intencao]}.`,
    'Fui informado(a) dos riscos e efeitos colaterais, entre eles:',
    ...riscos.flatMap((r) => r.riscos.map((x) => `- ${x}${r.drogas.length ? ` (${r.drogas.join(', ')})` : ''}.`)),
    `Alternativas que me foram apresentadas: ${b.alternativas}`,
    'Recebi as orientações sobre os cuidados em casa e sei que devo procurar o hospital em caso de febre, sangramento, falta de ar, dor no peito, '
      + 'diarreia ou vômitos que não param. Tive a oportunidade de fazer perguntas, e elas foram respondidas.',
    'Sei que posso revogar este consentimento a qualquer momento, sem prejuízo do meu atendimento.',
    'Autorizo o início do tratamento e as condutas necessárias diante de situações imprevistas durante as aplicações.',
    `${t.name}, ${brData(hojeDe(ctx))}.`,
  ].join('\n');

  let assinaturaId: string | null = null, link: string | null = null, avisos: string[] = [];
  if (b.canal === 'eletronico') {
    const s = await solicitarTexto(db, ctx, { patientId: p.id, titulo: TITULO, texto, enviar_link: b.enviar_link }, baseUrl);
    assinaturaId = s.id; link = s.link; avisos = s.avisos;
  }
  const code = await codigo(db, ctx);
  const hash = sha(JSON.stringify({ code, hospital: t.name, medico: [m.name, m.council], paciente: p.id, protocolo: tp.code, texto }));
  const { rows: [c] } = await db.query(
    `INSERT INTO chemo_consents (tenant_id, code, patient_id, protocol_id, physician_id, physician_name, physician_council, intent, planned_cycles, drugs, risks,
                                 alternatives, content, content_sha256, channel, signature_request_id, issued_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [ctx.tenantId, code, p.id, tp.id, b.medico_id, m.name, m.council, b.intencao, b.ciclos_previstos ?? null, nomes, JSON.stringify(riscos),
     b.alternativas, texto, hash, b.canal, assinaturaId, ator(ctx)]);
  await audit(db, ctx, { entity: 'chemo_consent', entityId: c.id, action: 'emissao', newStatus: 'aguardando_assinatura',
    diff: { codigo: code, protocolo: tp.code, canal: b.canal, intencao: b.intencao, classes: riscos.map((r) => r.classe) } });
  return { ...(await ver(db, ctx, c.id)), link, avisos };
}

export async function assinarPapel(db: Db, ctx: Ctx, id: string, b: z.infer<typeof papelSchema>) {
  const c = await carregar(db, id, true);
  if (c.channel !== 'papel') throw new AppError(422, 'CANAL_ELETRONICO', 'Este consentimento é assinado pelo link eletrônico, não em papel');
  if (situacao(c) !== 'aguardando_assinatura') throw new AppError(409, 'CONSENTIMENTO_FECHADO', `O consentimento está ${situacao(c)}`);
  await db.query(`UPDATE chemo_consents SET paper_signed_at = now(), paper_signer_name = $2, paper_signer_role = $3, paper_witness = $4, paper_registered_by = $5 WHERE id = $1`,
    [id, b.nome, b.vinculo, b.testemunha, ator(ctx)]);
  await audit(db, ctx, { entity: 'chemo_consent', entityId: id, action: 'assinatura_papel', oldStatus: 'aguardando_assinatura', newStatus: 'assinado',
    diff: { vinculo: b.vinculo } });
  return ver(db, ctx, id);
}

export async function revogar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const c = await carregar(db, id, true);
  if (situacao(c) !== 'assinado') throw new AppError(409, 'CONSENTIMENTO_NAO_ASSINADO', `Só se revoga o consentimento assinado (está ${situacao(c)}); o pendente se cancela`);
  await db.query(`UPDATE chemo_consents SET revoked_at = now(), revoked_by = $2, revoke_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'chemo_consent', entityId: id, action: 'revogacao', oldStatus: 'assinado', newStatus: 'revogado', reason: b.motivo });
  return ver(db, ctx, id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const c = await carregar(db, id, true);
  const sit = situacao(c);
  if (sit === 'assinado') throw new AppError(409, 'CONSENTIMENTO_ASSINADO', 'O consentimento assinado não se cancela: registre a revogação');
  if (c.cancelled_at || c.revoked_at) throw new AppError(409, 'CONSENTIMENTO_FECHADO', `O consentimento está ${sit}`);
  if (c.signature_request_id && c.s_status === 'pendente') await cancelarAssinatura(db, ctx, c.signature_request_id, { motivo: `Consentimento ${c.code} cancelado: ${b.motivo}`.slice(0, 300) });
  await db.query(`UPDATE chemo_consents SET cancelled_at = now(), cancelled_by = $2, cancel_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo.slice(0, 300)]);
  await audit(db, ctx, { entity: 'chemo_consent', entityId: id, action: 'cancelamento', oldStatus: sit, newStatus: 'cancelado', reason: b.motivo });
  return ver(db, ctx, id);
}

export async function listar(db: Db, _ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(`${C_SQL} WHERE c.issued_at > now() - interval '12 months' OR (c.cancelled_at IS NULL AND c.revoked_at IS NULL) ORDER BY c.issued_at DESC LIMIT 500`);
  const todos = rows.map((c: any) => view(c));
  const lista = q.situacao === 'pendentes' ? todos.filter((c) => c.situacao === 'aguardando_assinatura')
    : q.situacao === 'assinados' ? todos.filter((c) => c.situacao === 'assinado') : todos;
  // infusões dos próximos 14 dias que seriam o 1º ciclo do protocolo, sem consentimento assinado
  const { rows: sem } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, p.name AS paciente, p.medical_record, tp.code AS protocolo
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN therapy_protocols tp ON tp.id = a.therapy_protocol_id
      WHERE a.type = 'medicacao' AND a.status IN ('agendado','confirmado') AND a.start_at BETWEEN now() - interval '1 day' AND now() + interval '14 days'
        AND NOT EXISTS (SELECT 1 FROM chemo_prescriptions q WHERE q.patient_id = a.patient_id AND q.protocol_id = a.therapy_protocol_id AND q.status = 'validada')
        AND NOT EXISTS (SELECT 1 FROM chemo_consents c LEFT JOIN signature_requests s ON s.id = c.signature_request_id
                         WHERE c.patient_id = a.patient_id AND c.protocol_id = a.therapy_protocol_id AND c.cancelled_at IS NULL AND c.revoked_at IS NULL
                           AND (c.paper_signed_at IS NOT NULL OR s.status = 'assinado'))
      ORDER BY a.start_at LIMIT 200`);
  return {
    consentimentos: lista,
    resumo: { aguardando_assinatura: todos.filter((c) => c.situacao === 'aguardando_assinatura').length,
      assinados: todos.filter((c) => c.situacao === 'assinado').length, revogados_12m: todos.filter((c) => c.situacao === 'revogado').length,
      recusados_12m: todos.filter((c) => c.situacao === 'recusado').length, infusoes_sem_consentimento: sem.length },
    infusoes_sem_consentimento: sem.map((a: any) => ({ id: a.id, atendimento: a.protocol, inicio: a.start_at, protocolo: a.protocolo,
      paciente: { nome: a.paciente, prontuario: a.medical_record } })),
  };
}

export async function doPaciente(db: Db, _ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${C_SQL} WHERE c.patient_id = $1 ORDER BY c.issued_at DESC LIMIT 100`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, consentimentos: rows.map((c: any) => view(c)) };
}

/** Regra da prescrição de QT: antes do 1º ciclo exige o assinado; revogado impede sempre. */
export async function exigirParaPrescrever(db: Db, patientId: string, protocolId: string, protocolo: string) {
  const { rows } = await db.query(`${C_SQL} WHERE c.patient_id = $1 AND c.protocol_id = $2 AND c.cancelled_at IS NULL ORDER BY c.issued_at DESC LIMIT 1`, [patientId, protocolId]);
  const c = rows[0];
  if (c?.revoked_at) throw new AppError(422, 'CONSENTIMENTO_REVOGADO', `O paciente revogou o consentimento ${c.code} do protocolo ${protocolo}: ${c.revoke_reason}`);
  if (c && situacao(c) === 'assinado') return;
  const { rows: [n] } = await db.query(`SELECT count(*)::int AS n FROM chemo_prescriptions WHERE patient_id = $1 AND protocol_id = $2 AND status = 'validada'`, [patientId, protocolId]);
  if (n.n > 0) return; // tratamento já iniciado antes do consentimento obrigatório
  throw new AppError(422, 'CONSENTIMENTO_PENDENTE', c
    ? `Antes do 1º ciclo, o consentimento ${c.code} precisa estar assinado (está ${situacao(c).replace('_', ' ')})`
    : `Antes do 1º ciclo do protocolo ${protocolo}, emita o consentimento e colha a assinatura do paciente (aba Consentimento de QT)`);
}

/** Resumo para o prontuário: os consentimentos ativos ou revogados. */
export async function doProntuario(db: Db, patientId: string) {
  const { rows } = await db.query(`${C_SQL} WHERE c.patient_id = $1 AND c.cancelled_at IS NULL ORDER BY c.issued_at DESC LIMIT 20`, [patientId]);
  return rows.map((c: any) => view(c)).filter((c) => c.situacao !== 'cancelado')
    .map((c) => ({ codigo: c.codigo, protocolo: c.protocolo.codigo, situacao: c.situacao, em: c.assinatura?.em ?? c.emitido.em }));
}

// ---------------------------------------------------------------- impressão (para assinar em papel)

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
export function paginaImpressa(c: Consentimento & { texto?: string; hash?: string }, hospital: string, tz: string) {
  const dia = (d: Date) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(TITULO)} ${esc(c.codigo)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:0 auto;padding:20px 16px 48px;color:#1f2933;background:#f7f9fa;line-height:1.5}
.muted{color:#5f6b76}.card{border:1px solid #f3b2b2;background:#fdecec;border-radius:12px;padding:10px 14px;margin:10px 0}.ass2{display:flex;gap:24px}.ass2>div{flex:1}${ESTILO_IMPRESSO}</style></head>
<body><div class="doc">${c.situacao === 'revogado' || c.situacao === 'cancelado' ? `<div class="card">Consentimento ${esc(c.situacao.toUpperCase())}${c.revogacao ? ` em ${esc(dia(c.revogacao.em))}: ${esc(c.revogacao.motivo)}` : ''}${c.cancelamento ? ` em ${esc(dia(c.cancelamento.em))}: ${esc(c.cancelamento.motivo)}` : ''}</div>` : ''}
<p class="muted">${esc(hospital)}</p><h1>Termo de consentimento para quimioterapia</h1>
<p class="texto">${esc(c.texto).replace(/\n/g, '<br>')}</p>
<div class="ass2"><div class="assinatura"><div class="linha-ass"></div>${esc(c.paciente.nome)}<div class="muted">paciente ou responsável legal</div></div>
<div class="assinatura"><div class="linha-ass"></div>${esc(c.medico.nome)}<br>${esc(c.medico.conselho)}<div class="muted">médico(a)</div></div></div>
<div class="assinatura"><div class="linha-ass"></div>Testemunha<div class="muted">nome legível</div></div>
<p class="muted small">Consentimento ${esc(c.codigo)} · ${c.canal === 'papel' ? 'assinatura em papel' : 'assinatura eletrônica'}${c.assinatura ? ` · assinado em ${esc(dia(c.assinatura.em))} por ${esc(c.assinatura.nome)}` : ''} · hash ${esc(c.hash)}</p></div>
<p class="muted small naoimprime">Imprima pelo navegador (Ctrl+P).</p></body></html>`;
}
