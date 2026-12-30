/**
 * Transferência entre hospitais (ADR-720).
 *  - Entrada: outro hospital pede vaga para um paciente, que pode não ter cadastro ainda. Saída: o paciente daqui vai para outro.
 *  - Cada telefonema fica registrado: com quem, quando e a resposta. O tempo de espera corre do pedido até o aceite.
 *  - O paciente só sai com aceite do destino (nome e CRM), resumo clínico, médico responsável, transporte, equipe e o acordo do
 *    paciente ou do responsável, ou o risco iminente de morte. Vaga zero, na emergência, dispensa o aceite: vale o número da regulação.
 *  - Depois da saída, o resumo não muda: é o que viajou com o paciente. Encerrada, a transferência não muda mais.
 *  - Reservar leito, dar alta e pedir a ambulância seguem nos módulos deles.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso, ESTILO_IMPRESSO } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const chaves = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
export const DIRECOES = { entrada: 'Entrada', saida: 'Saída' } as const;
export const MOTIVOS = { recurso: 'Falta de recurso ou equipamento', especialidade: 'Falta de especialidade', uti: 'Falta de vaga de UTI', convenio: 'Rede do convênio', familia: 'Pedido da família', continuidade: 'Continuar o tratamento', outro: 'Outro' } as const;
/** Espera até o aceite, em horas, a partir da qual o sistema destaca. */
export const PRIORIDADES = { emergencia: { nome: 'Emergência', horas: 1 }, urgente: { nome: 'Urgente', horas: 12 }, eletiva: { nome: 'Eletiva', horas: 72 } } as const;
export const LEITOS = { enfermaria: 'Enfermaria', uti: 'UTI', isolamento: 'Isolamento', emergencia: 'Emergência', procedimento: 'Só para procedimento' } as const;
export const TRANSPORTES = { ambulancia_basica: 'Ambulância básica', uti_movel: 'UTI móvel', aereo: 'Transporte aéreo', proprio: 'Meios próprios', outro: 'Outro' } as const;
export const ACORDOS = { paciente: 'O paciente concorda', responsavel: 'O responsável concorda', risco_iminente: 'Risco iminente de morte, sem tempo de consultar' } as const;
export const SITUACOES = { procurando: 'Procurando vaga', aceita: 'Vaga aceita', a_caminho: 'A caminho', concluida: 'Concluída', cancelada: 'Cancelada' } as const;
export const EVENTOS = { pedido: 'Pedido', contato: 'Contato', recusa: 'Vaga recusada', aceite: 'Vaga aceita', desistencia: 'Aceite desfeito', saida: 'Saída', chegada: 'Chegada', cancelamento: 'Cancelamento', nota: 'Anotação' } as const;

const texto = (min: number, max: number) => z.string().trim().min(min).max(max), hora = z.string().datetime({ offset: true });
const medicoCrm = texto(3, 160).refine((s) => /\d{3,}/.test(s), 'Informe o nome e o número do CRM');
export const listaSchema = z.object({ situacao: z.enum(['abertas', 'encerradas', 'todas']).default('abertas'), direcao: z.enum(chaves(DIRECOES)).optional(), busca: z.string().trim().max(80).optional() });
export const pacienteSchema = z.object({ prontuario: texto(1, 40) });
export const criarSchema = z.object({ direcao: z.enum(chaves(DIRECOES)), prontuario: texto(1, 40).optional(), nome: texto(3, 160).optional(), motivo: z.enum(chaves(MOTIVOS)), prioridade: z.enum(chaves(PRIORIDADES)), leito: z.enum(chaves(LEITOS)), necessidades: texto(2, 500).optional(),
  hospital: texto(2, 160).optional(), contato: texto(2, 160).optional(), resumo: texto(20, 6000).optional(), medico: medicoCrm.optional(), pedido_em: hora.optional() }).strict()
  .refine((b) => b.prontuario || (b.direcao === 'entrada' && b.nome), 'Informe o prontuário; na entrada, vale só o nome')
  .refine((b) => b.direcao === 'saida' || b.hospital, 'Informe o hospital que pede a vaga');
export const editarSchema = z.object({ motivo: z.enum(chaves(MOTIVOS)).optional(), prioridade: z.enum(chaves(PRIORIDADES)).optional(), leito: z.enum(chaves(LEITOS)).optional(), necessidades: texto(2, 500).nullable().optional(), resumo: texto(20, 6000).optional(), medico: medicoCrm.optional(), regulacao: texto(2, 60).nullable().optional() }).strict()
  .refine((b) => Object.keys(b).length > 0, 'Nada para alterar');
const base = { em: hora.optional(), nota: texto(2, 1000).optional() };
export const passoSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('contato'), hospital: texto(2, 160), pessoa: texto(2, 160).optional(), ...base }).strict(),
  z.object({ acao: z.literal('recusa'), hospital: texto(2, 160), pessoa: texto(2, 160).optional(), em: hora.optional(), nota: texto(2, 1000) }).strict(),
  z.object({ acao: z.literal('aceite'), hospital: texto(2, 160).optional(), aceito_por: medicoCrm, vaga: texto(1, 60).optional(), regulacao: texto(2, 60).optional(), ...base }).strict(),
  z.object({ acao: z.literal('vaga_zero'), hospital: texto(2, 160).optional(), regulador: medicoCrm, regulacao: texto(2, 60), ...base }).strict(),
  z.object({ acao: z.literal('desistencia'), em: hora.optional(), nota: texto(2, 1000) }).strict(),
  z.object({ acao: z.literal('saida'), transporte: z.enum(chaves(TRANSPORTES)), equipe: texto(3, 200), acordo: z.enum(chaves(ACORDOS)).optional(), ...base }).strict(),
  z.object({ acao: z.literal('chegada'), prontuario: texto(1, 40).optional(), pessoa: texto(2, 160).optional(), ...base }).strict(),
  z.object({ acao: z.literal('cancelar'), em: hora.optional(), nota: texto(2, 1000) }).strict(),
  z.object({ acao: z.literal('nota'), em: hora.optional(), nota: texto(2, 1000) }).strict(),
]);

const SQL = `SELECT t.*, coalesce(p.name, t.patient_name) AS paciente, p.medical_record, p.cpf, to_char(p.birth_date, 'YYYY-MM-DD') AS nascimento,
    (SELECT count(*)::int FROM hospital_transfer_events e WHERE e.transfer_id = t.id AND e.kind IN ('contato', 'recusa')) AS contatos, (SELECT count(*)::int FROM hospital_transfer_events e WHERE e.transfer_id = t.id AND e.kind = 'recusa') AS recusas,
    (SELECT max(e.happened_at) FROM hospital_transfer_events e WHERE e.transfer_id = t.id) AS ultimo
  FROM hospital_transfers t LEFT JOIN patients p ON p.id = t.patient_id`;
const horas = (a: Date | string, b: Date | string | null) => Math.max(0, Math.round((+new Date(b ?? Date.now()) - +new Date(a)) / 36e4) / 10);
function view(t: any) {
  const pri = PRIORIDADES[t.priority as keyof typeof PRIORIDADES], espera = horas(t.requested_at, t.accepted_at ?? t.closed_at), faltam = [!t.summary && 'resumo clínico', !t.physician && 'médico responsável com CRM'].filter(Boolean) as string[];
  return { id: t.id as string, codigo: t.code as string, direcao: t.direction as keyof typeof DIRECOES, situacao: t.status as keyof typeof SITUACOES, situacao_nome: SITUACOES[t.status as keyof typeof SITUACOES], paciente: { nome: t.paciente as string, prontuario: t.medical_record as string | null, nascimento: t.nascimento as string | null },
    motivo: t.reason as keyof typeof MOTIVOS, motivo_nome: MOTIVOS[t.reason as keyof typeof MOTIVOS], prioridade: t.priority as keyof typeof PRIORIDADES, prioridade_nome: pri.nome, leito: t.bed_need as keyof typeof LEITOS, leito_nome: LEITOS[t.bed_need as keyof typeof LEITOS], necessidades: t.needs as string | null,
    resumo: t.summary as string | null, medico: t.physician as string | null, hospital: t.other_hospital as string | null, aceito_por: t.accepted_by as string | null, vaga_zero: t.zero_vacancy as boolean, regulacao: t.regulation_ref as string | null, vaga: t.bed as string | null, transporte: t.transport as keyof typeof TRANSPORTES | null, transporte_nome: t.transport ? TRANSPORTES[t.transport as keyof typeof TRANSPORTES] : null,
    equipe: t.crew as string | null, acordo_nome: t.consent ? ACORDOS[t.consent as keyof typeof ACORDOS] : null, pedido: t.requested_at as Date, aceita: t.accepted_at as Date | null, saiu: t.departed_at as Date | null, chegou: t.arrived_at as Date | null, encerrada: t.closed_at as Date | null, ultimo: t.ultimo as Date,
    espera_h: espera, demorou: t.status === 'procurando' && espera > pri.horas, viagem_h: t.departed_at && t.arrived_at ? horas(t.departed_at, t.arrived_at) : null, contatos: t.contatos as number, recusas: t.recusas as number, faltam: t.direction === 'saida' && !t.departed_at ? faltam : [] };
}
const DEMORA = `t.status = 'procurando' AND now() - t.requested_at > CASE t.priority WHEN 'emergencia' THEN interval '${PRIORIDADES.emergencia.horas} hours' WHEN 'urgente' THEN interval '${PRIORIDADES.urgente.horas} hours' ELSE interval '${PRIORIDADES.eletiva.horas} hours' END`;
export async function listar(db: Db, _ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const dig = (q.busca ?? '').replace(/\D/g, '');
  const { rows } = await db.query(`${SQL} WHERE ${{ abertas: `t.status NOT IN ('concluida', 'cancelada')`, encerradas: `t.status IN ('concluida', 'cancelada')`, todas: 'true' }[q.situacao]} AND ($1::text IS NULL OR t.direction = $1)
      AND ($2::text IS NULL OR coalesce(p.name, t.patient_name) ILIKE '%' || $2 || '%' OR upper(p.medical_record) = upper($2) OR upper(t.code) = upper($2) OR t.other_hospital ILIKE '%' || $2 || '%' OR (length($3) = 11 AND p.cpf = $3))
    ORDER BY (t.status IN ('concluida', 'cancelada')), CASE t.priority WHEN 'emergencia' THEN 0 WHEN 'urgente' THEN 1 ELSE 2 END, CASE WHEN t.closed_at IS NULL THEN t.requested_at END, t.closed_at DESC LIMIT 200`, [q.direcao ?? null, q.busca || null, dig]);
  const { rows: [r] } = await db.query(`SELECT count(*) FILTER (WHERE t.status = 'procurando')::int AS procurando, count(*) FILTER (WHERE ${DEMORA})::int AS demoradas, count(*) FILTER (WHERE t.status = 'aceita')::int AS aceitas, count(*) FILTER (WHERE t.status = 'a_caminho')::int AS a_caminho FROM hospital_transfers t`);
  const { rows: mes } = await db.query(`SELECT t.direction, count(*)::int AS pedidos, count(*) FILTER (WHERE t.status = 'concluida')::int AS concluidas, count(*) FILTER (WHERE t.status = 'cancelada')::int AS canceladas,
      round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM t.accepted_at - t.requested_at) / 3600) FILTER (WHERE t.accepted_at IS NOT NULL))::numeric, 1) AS mediana FROM hospital_transfers t WHERE t.requested_at > now() - interval '90 days' GROUP BY 1`);
  const m = (d: string) => { const x = mes.find((y: any) => y.direction === d); return { pedidos: (x?.pedidos ?? 0) as number, concluidas: (x?.concluidas ?? 0) as number, canceladas: (x?.canceladas ?? 0) as number, espera_mediana_h: x?.mediana == null ? null : Number(x.mediana) }; };
  return { itens: rows.map(view), resumo: r as { procurando: number; demoradas: number; aceitas: number; a_caminho: number }, trimestre: { entrada: m('entrada'), saida: m('saida') },
    opcoes: { direcoes: DIRECOES, motivos: MOTIVOS, prioridades: Object.fromEntries(Object.entries(PRIORIDADES).map(([k, v]) => [k, v.nome])), leitos: LEITOS, transportes: TRANSPORTES, acordos: ACORDOS } };
}
export async function doPaciente(db: Db, _ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows } = await db.query(`${SQL} WHERE upper(p.medical_record) = upper($1) ORDER BY t.requested_at DESC LIMIT 20`, [q.prontuario]); return { transferencias: rows.map(view) };
}
export async function ver(db: Db, _ctx: Ctx, id: string) {
  const { rows: [t] } = await db.query(`${SQL} WHERE t.id = $1`, [id]); if (!t) throw notFound('Transferência');
  const { rows } = await db.query(`SELECT * FROM hospital_transfer_events WHERE transfer_id = $1 ORDER BY happened_at DESC, created_at DESC`, [id]);
  return { ...view(t), eventos: rows.map((e: any) => ({ tipo: e.kind as keyof typeof EVENTOS, nome: EVENTOS[e.kind as keyof typeof EVENTOS], hospital: e.hospital as string | null, pessoa: e.person as string | null, em: e.happened_at as Date, nota: e.note as string | null, por: e.created_by as string })) };
}
async function achar(db: Db, pr: string) {
  const { rows: [p] } = await db.query(`SELECT p.id, EXISTS (SELECT 1 FROM patient_deaths d WHERE d.patient_id = p.id AND d.revoked_at IS NULL) AS falecido FROM patients p WHERE upper(p.medical_record) = upper($1)`, [pr]);
  if (!p) throw notFound('Paciente'); if (p.falecido) throw new AppError(422, 'PACIENTE_FALECIDO', 'O paciente tem óbito registrado'); return p.id as string;
}
/** Uma transferência aberta por paciente; a trava vale para dois pedidos ao mesmo tempo. */
async function livre(db: Db, pid: string, menos: string | null = null) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('trf:' || $1::text))`, [pid]);
  const { rows: [a] } = await db.query(`SELECT code FROM hospital_transfers WHERE patient_id = $1 AND status NOT IN ('concluida', 'cancelada') AND id IS DISTINCT FROM $2`, [pid, menos]);
  if (a) throw new AppError(409, 'TRANSFERENCIA_ABERTA', `O paciente já tem a transferência ${a.code} aberta`);
}
const evento = (db: Db, ctx: Ctx, id: string, k: keyof typeof EVENTOS, em: Date, o: { hospital?: string | null; pessoa?: string | null; nota?: string | null } = {}) =>
  db.query(`INSERT INTO hospital_transfer_events (tenant_id, transfer_id, kind, hospital, person, happened_at, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.tenantId, id, k, o.hospital ?? null, o.pessoa ?? null, em, o.nota ?? null, ator(ctx)]);
function quando(em: string | undefined, depois: Date | null, rotulo = 'do pedido') {
  const d = em ? new Date(em) : new Date(); if (+d > Date.now() + 60_000) throw new AppError(422, 'DATA_FUTURA', 'A hora não pode ser no futuro');
  // o campo da tela vai até o minuto
  if (depois && +d < Math.floor(+new Date(depois) / 6e4) * 6e4) throw new AppError(422, 'HORA_FORA_DE_ORDEM', `A hora não pode ser antes ${rotulo}`);
  return depois && +d < +new Date(depois) ? new Date(depois) : d;
}
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const pid = b.prontuario ? await achar(db, b.prontuario) : null; if (pid) await livre(db, pid);
  const em = quando(b.pedido_em, null), ano = diaIso(new Date(), ctx.timezone).slice(0, 4);
  const { rows: [n] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `trf_${ano}`]);
  const { rows: [t] } = await db.query(`INSERT INTO hospital_transfers (tenant_id, code, direction, patient_id, patient_name, reason, priority, bed_need, needs, summary, physician, other_hospital, requested_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id, code`,
    [ctx.tenantId, `TRF-${ano}-${String(n.value).padStart(6, '0')}`, b.direcao, pid, pid ? null : b.nome, b.motivo, b.prioridade, b.leito, b.necessidades ?? null, b.resumo ?? null, b.medico ?? null, b.direcao === 'entrada' ? b.hospital : null, em, ator(ctx)]);
  await evento(db, ctx, t.id, 'pedido', em, { hospital: b.hospital, pessoa: b.contato });
  await audit(db, ctx, { entity: 'hospital_transfer', entityId: t.id, action: 'criacao', newStatus: 'procurando', diff: { codigo: t.code, direcao: b.direcao, prioridade: b.prioridade } });
  return ver(db, ctx, t.id);
}
async function abrir(db: Db, id: string) {
  const { rows: [t] } = await db.query(`SELECT * FROM hospital_transfers WHERE id = $1 FOR UPDATE`, [id]); if (!t) throw notFound('Transferência');
  if (['concluida', 'cancelada'].includes(t.status)) throw new AppError(409, 'TRANSFERENCIA_ENCERRADA', `A transferência está ${t.status}`); return t;
}
async function mudar(db: Db, id: string, m: Record<string, unknown>) {
  const k = Object.keys(m).filter((c) => m[c] !== undefined); if (k.length) await db.query(`UPDATE hospital_transfers SET ${k.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...k.map((c) => m[c])]);
}
export async function editar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof editarSchema>) {
  const t = await abrir(db, id); if (t.departed_at && (b.resumo !== undefined || b.medico !== undefined)) throw new AppError(409, 'PACIENTE_JA_SAIU', 'O resumo já viajou com o paciente e não muda. Use uma anotação');
  if (t.zero_vacancy && ((b.prioridade && b.prioridade !== 'emergencia') || b.regulacao === null)) throw new AppError(409, 'VAGA_ZERO', 'Na vaga zero, a emergência e o número da regulação ficam');
  await mudar(db, id, { reason: b.motivo, priority: b.prioridade, bed_need: b.leito, needs: b.necessidades, summary: b.resumo, physician: b.medico, regulation_ref: b.regulacao });
  await audit(db, ctx, { entity: 'hospital_transfer', entityId: id, action: 'alteracao', diff: { campos: Object.keys(b) } }); return ver(db, ctx, id);
}
export async function passo(db: Db, ctx: Ctx, id: string, b: z.infer<typeof passoSchema>) {
  const t = await abrir(db, id), so = (...s: string[]) => { if (!s.includes(t.status)) throw new AppError(409, 'SITUACAO_INVALIDA', `A transferência está em "${SITUACOES[t.status as keyof typeof SITUACOES].toLowerCase()}"`); };
  let novo = t.status as string;
  if (b.acao === 'contato' || b.acao === 'recusa') { so('procurando'); if (b.acao === 'recusa' && t.direction === 'entrada') throw new AppError(422, 'ENTRADA_SEM_RECUSA', 'Para não receber o paciente, cancele com o motivo'); await evento(db, ctx, id, b.acao, quando(b.em, t.requested_at), b); }
  else if (b.acao === 'aceite' || b.acao === 'vaga_zero') { so('procurando'); const hosp = b.hospital ?? t.other_hospital, em = quando(b.em, t.requested_at), zero = b.acao === 'vaga_zero', quem = b.acao === 'vaga_zero' ? b.regulador : b.aceito_por; if (!hosp) throw new AppError(422, 'HOSPITAL_OBRIGATORIO', 'Informe o hospital');
    if (zero && t.priority !== 'emergencia') throw new AppError(422, 'VAGA_ZERO_SO_EMERGENCIA', 'Vaga zero é só para emergência: mude a prioridade antes, se for o caso');
    novo = 'aceita'; await mudar(db, id, { status: novo, other_hospital: t.direction === 'entrada' ? t.other_hospital : hosp, accepted_by: quem, accepted_at: em, zero_vacancy: zero, regulation_ref: b.regulacao, bed: b.acao === 'aceite' ? b.vaga : undefined });
    await evento(db, ctx, id, 'aceite', em, { hospital: t.direction === 'entrada' ? null : hosp, pessoa: quem, nota: [zero ? `Vaga zero, regulação ${b.regulacao}` : null, b.nota].filter(Boolean).join('. ') || null }); }
  else if (b.acao === 'desistencia') { so('aceita'); novo = 'procurando'; const em = quando(b.em, t.accepted_at, 'do aceite'); await mudar(db, id, { status: novo, accepted_by: null, accepted_at: null, zero_vacancy: false, bed: null, ...(t.direction === 'saida' ? { other_hospital: null } : {}) }); await evento(db, ctx, id, 'desistencia', em, { hospital: t.other_hospital, nota: b.nota }); }
  else if (b.acao === 'saida') { so('aceita'); const f = [!t.summary && 'o resumo clínico', !t.physician && 'o médico responsável com CRM', !b.acordo && 'o acordo do paciente ou do responsável'].filter(Boolean);
    if (t.direction === 'saida' && f.length) throw new AppError(422, 'FALTA_PARA_SAIR', `Falta ${f.join(', ')}`);
    novo = 'a_caminho'; const em = quando(b.em, t.accepted_at, 'do aceite'); await mudar(db, id, { status: novo, departed_at: em, transport: b.transporte, crew: b.equipe, consent: b.acordo }); await evento(db, ctx, id, 'saida', em, { pessoa: b.equipe, nota: [TRANSPORTES[b.transporte], b.nota].filter(Boolean).join('. ') }); }
  else if (b.acao === 'chegada') { t.direction === 'entrada' ? so('aceita', 'a_caminho') : so('a_caminho'); let pid = t.patient_id as string | null;
    if (b.prontuario) { const p = await achar(db, b.prontuario); if (pid && p !== pid) throw new AppError(409, 'OUTRO_PACIENTE', 'A transferência é de outro paciente'); if (!pid) await livre(db, p, id); pid = p; } if (!pid) throw new AppError(422, 'CADASTRE_O_PACIENTE', 'Cadastre o paciente e informe o prontuário');
    novo = 'concluida'; const em = quando(b.em, t.departed_at ?? t.accepted_at, t.departed_at ? 'da saída' : 'do aceite'); await mudar(db, id, { status: novo, patient_id: pid, arrived_at: em, closed_at: new Date() }); await evento(db, ctx, id, 'chegada', em, { pessoa: b.pessoa, nota: b.nota }); }
  else if (b.acao === 'cancelar') { so('procurando', 'aceita'); novo = 'cancelada'; const em = quando(b.em, t.requested_at); await mudar(db, id, { status: novo, closed_at: new Date() }); await evento(db, ctx, id, 'cancelamento', em, { nota: b.nota }); }
  else await evento(db, ctx, id, 'nota', quando(b.em, null), { nota: b.nota });
  await audit(db, ctx, { entity: 'hospital_transfer', entityId: id, action: b.acao, oldStatus: t.status, newStatus: novo, diff: { codigo: t.code } }); return ver(db, ctx, id);
}
/** Rascunho do resumo com o que já está no prontuário; o médico confere e completa. */
export async function rascunho(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, birth_date::text AS nasc, no_known_allergies FROM patients WHERE upper(medical_record) = upper($1)`, [q.prontuario]); if (!p) throw notFound('Paciente');
  const { rows: al } = await db.query(`SELECT substance, reaction FROM patient_allergies WHERE patient_id = $1 AND status = 'ativa' ORDER BY substance`, [p.id]), { rows: pb } = await db.query(`SELECT description, cid10 FROM patient_problems WHERE patient_id = $1 AND status = 'ativo' ORDER BY onset_on NULLS LAST LIMIT 12`, [p.id]);
  const { rows: [ca] } = await db.query(`SELECT topography, morphology, stage_group FROM cancer_cases WHERE patient_id = $1 ORDER BY diagnosis_date DESC LIMIT 1`, [p.id]), { rows: [ev] } = await db.query(`SELECT signed_at, assessment, plan FROM clinical_notes WHERE patient_id = $1 AND addendum_of IS NULL ORDER BY signed_at DESC LIMIT 1`, [p.id]);
  const { rows: [sv] } = await db.query(`SELECT * FROM vital_signs WHERE patient_id = $1 ORDER BY measured_at DESC LIMIT 1`, [p.id]), { rows: md } = await db.query(`SELECT i.drug, i.dose, i.route, i.frequency FROM med_reconciliation_items i WHERE i.removed_reason IS NULL AND i.reconciliation_id = (SELECT r.id FROM med_reconciliations r WHERE r.patient_id = $1 AND r.status = 'concluida' ORDER BY r.concluded_at DESC LIMIT 1)`, [p.id]);
  const br = (d: string) => d.slice(0, 10).split('-').reverse().join('/'), dh = (d: Date) => new Date(d).toLocaleString('pt-BR', { timeZone: ctx.timezone, dateStyle: 'short', timeStyle: 'short' }), v = (n: unknown) => String(n).replace('.', ',');
  const sinais = sv ? [sv.systolic_bp && `PA ${sv.systolic_bp}/${sv.diastolic_bp}`, sv.heart_rate && `FC ${sv.heart_rate}`, sv.resp_rate && `FR ${sv.resp_rate}`, sv.spo2 && `SpO2 ${sv.spo2}%`, sv.temperature && `T ${v(sv.temperature)} °C`].filter(Boolean).join(', ') : '';
  const linhas = [`Paciente: ${p.name}${p.nasc ? `, nascimento ${br(p.nasc)}` : ''}.`, ca && `Diagnóstico oncológico: ${[ca.topography, ca.morphology, ca.stage_group && `estádio ${String(ca.stage_group).replaceAll('_', ' ')}`].filter(Boolean).join(', ')}.`, pb.length && `Problemas ativos: ${pb.map((x: any) => `${x.description}${x.cid10 ? ` (${x.cid10})` : ''}`).join('; ')}.`,
    `Alergias: ${al.length ? al.map((x: any) => `${x.substance}${x.reaction ? ` (${x.reaction})` : ''}`).join('; ') : p.no_known_allergies ? 'nega' : 'não verificadas'}.`, md.length && `Medicamentos em uso: ${md.map((x: any) => [x.drug, x.dose, x.route, x.frequency].filter(Boolean).join(' ')).join('; ')}.`,
    ev && `Última evolução (${dh(ev.signed_at)}): ${[ev.assessment, ev.plan].filter(Boolean).join(' ')}`, sinais && `Sinais vitais (${dh(sv.measured_at)}): ${sinais}.`, 'Motivo da transferência e estado atual: '].filter(Boolean);
  return { texto: linhas.join('\n').slice(0, 5900) };
}
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export async function imprimir(db: Db, ctx: Ctx, id: string) {
  const t = await ver(db, ctx, id); if (!t.resumo) throw new AppError(422, 'SEM_RESUMO', 'Escreva o resumo clínico antes de imprimir');
  const dh = (d: Date | null) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: ctx.timezone, dateStyle: 'short', timeStyle: 'short' }) : '—'), entra = t.direcao === 'entrada';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Transferência ${esc(t.codigo)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:0 auto;padding:20px 16px 48px;color:#1f2933;background:#f7f9fa;line-height:1.5}.muted{color:#5f6b76}${ESTILO_IMPRESSO}.texto{white-space:pre-line;overflow-wrap:anywhere}</style></head>
<body><div class="doc"><p class="muted">${esc(ctx.tenantName)}</p><h1>Resumo para transferência</h1>
<p>Paciente: <b>${esc(t.paciente.nome)}</b>${t.paciente.prontuario ? `, prontuário ${esc(t.paciente.prontuario)}` : ''}${t.paciente.nascimento ? `, nascimento ${esc(t.paciente.nascimento.split('-').reverse().join('/'))}` : ''}.<br>
De: ${esc(entra ? t.hospital : ctx.tenantName)}. Para: ${esc(entra ? ctx.tenantName : t.hospital ?? 'a definir')}.<br>Prioridade: ${esc(t.prioridade_nome)}. Leito: ${esc(t.leito_nome)}. Motivo: ${esc(t.motivo_nome)}.${t.necessidades ? `<br>Precisa de: ${esc(t.necessidades)}.` : ''}</p>
<p class="texto">${esc(t.resumo)}</p>
<p>${t.vaga_zero ? `Vaga zero: regulação ${esc(t.regulacao)}, médico regulador ${esc(t.aceito_por)}` : t.aceito_por ? `Aceito por ${esc(t.aceito_por)}${t.regulacao ? `, regulação ${esc(t.regulacao)}` : ''}` : 'Ainda sem aceite do destino'}${t.aceita ? `, em ${dh(t.aceita)}` : ''}.${t.saiu ? `<br>Saída em ${dh(t.saiu)}: ${esc(t.transporte_nome)}, ${esc(t.equipe)}.${t.acordo_nome ? ` ${esc(t.acordo_nome)}.` : ''}` : ''}</p>
<div class="assinatura"><div class="linha-ass"></div>${esc(t.medico ?? 'Médico responsável e CRM')}<div class="muted">médico responsável</div></div><p class="muted small">Transferência ${esc(t.codigo)}${t.saiu ? '' : ' · RASCUNHO, o paciente ainda não saiu'}</p></div><p class="muted naoimprime">Imprima pelo navegador (Ctrl+P).</p></body></html>`;
}
/** Meu dia: transferências abertas; o destaque é a espera longa pela vaga. */
export const MEU_DIA_SQL = `SELECT count(*) FILTER (WHERE t.status NOT IN ('concluida', 'cancelada'))::int AS n, count(*) FILTER (WHERE ${DEMORA})::int AS extra FROM hospital_transfers t`;
