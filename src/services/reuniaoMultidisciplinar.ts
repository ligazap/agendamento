/**
 * Reunião multidisciplinar (tumor board) (ADR-107): o caso oncológico é discutido por oncologia clínica, cirurgia,
 * radioterapia e quem mais a equipe chamar, e a conduta fica registrada, com a execução acompanhada.
 *  - Reunião: título (ex.: "Tumores de mama"), data e hora; a pauta recebe os casos (paciente, quem apresenta, a pergunta
 *    à reunião, o resumo e o CID). Um caso em pauta por paciente.
 *  - Abrir a reunião congela os participantes: ao menos 3 profissionais, com 2 médicos de especialidades diferentes.
 *  - Cada caso: conduta (cirurgia, quimioterapia, radioterapia... ou mais exames) com o detalhe, consenso ou divergência
 *    registrada; ou adiado com motivo. Encerrar a reunião adia os casos não discutidos; a ata fica para imprimir.
 *  - Execução: a conduta decidida fica pendente até alguém registrar que foi executada (ex.: agendada a cirurgia);
 *    depois de 14 dias, aparece como atrasada.
 *  - A decisão entra na linha do tempo do prontuário. Reunião encerrada e caso decidido não mudam (gatilho no banco).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { ESTILO_IMPRESSO } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
export const PRAZO_EXECUCAO_DIAS = 14;
export const MIN_PARTICIPANTES = 3;
export const CONDUTAS = {
  cirurgia: 'Cirurgia', quimioterapia: 'Quimioterapia', radioterapia: 'Radioterapia', quimiorradioterapia: 'Quimiorradioterapia',
  hormonioterapia: 'Hormonioterapia', terapia_alvo: 'Terapia-alvo ou imunoterapia', seguimento: 'Seguimento (sem tratamento ativo agora)',
  cuidados_paliativos: 'Cuidados paliativos', mais_exames: 'Mais exames antes de decidir', outro: 'Outra conduta',
} as const;
type Conduta = keyof typeof CONDUTAS;
const CONDUTA_KEYS = Object.keys(CONDUTAS) as [Conduta, ...Conduta[]];

export const reuniaoSchema = z.object({
  titulo: z.string().trim().min(3).max(120),
  data_hora: z.string().datetime({ offset: true }),
}).strict();
export const listaSchema = z.object({ situacao: z.enum(['proximas', 'realizadas', 'todas']).default('proximas') });
export const casoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  apresentado_por: z.string().uuid(),
  pergunta: z.string().trim().min(10).max(1000),
  resumo: z.string().trim().min(20).max(4000),
  cid: z.string().trim().toUpperCase().regex(/^[A-Z]\d{2}(\.\d{1,2})?$/, 'CID-10 no formato A00 ou A00.0').optional(),
}).strict();
export const abrirSchema = z.object({ participantes: z.array(z.string().uuid()).min(MIN_PARTICIPANTES).max(40) }).strict();
export const decisaoSchema = z.object({
  conduta: z.enum(CONDUTA_KEYS),
  detalhe: z.string().trim().min(10).max(3000),
  consenso: z.boolean(),
  divergencia: z.string().trim().min(5).max(1500).optional(),
}).strict().refine((b) => b.consenso || !!b.divergencia, { message: 'Sem consenso, registre a divergência', path: ['divergencia'] });
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(500) }).strict();
export const execucaoSchema = z.object({ nota: z.string().trim().min(5).max(1000) }).strict();
export const pendentesSchema = z.object({ busca: z.string().trim().max(40).optional() });

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [k] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `rmd_${ano}`]);
  return `RMD-${ano}-${String(k.value).padStart(4, '0')}`;
}

// ---------------------------------------------------------------- consultar

const CASO_SQL = `
  SELECT c.*, p.name AS paciente, p.medical_record, pr.name AS apresentador, b.code AS reuniao_codigo, b.title AS reuniao_titulo, b.scheduled_at AS reuniao_data
    FROM tumor_board_cases c JOIN patients p ON p.id = c.patient_id JOIN professionals pr ON pr.id = c.presenter_id JOIN tumor_boards b ON b.id = c.board_id`;

function casoView(c: any) {
  const prazo = c.decided_at ? new Date(new Date(c.decided_at).getTime() + PRAZO_EXECUCAO_DIAS * 86_400_000) : null;
  return {
    id: c.id as string, reuniao: { id: c.board_id as string, codigo: c.reuniao_codigo as string, titulo: c.reuniao_titulo as string, data: c.reuniao_data as Date },
    paciente: { id: c.patient_id as string, nome: c.paciente as string, prontuario: c.medical_record as string },
    apresentado_por: { id: c.presenter_id as string, nome: c.apresentador as string },
    pergunta: c.question as string, resumo: c.summary as string, cid: c.cid as string | null, situacao: c.status as 'pauta' | 'discutido' | 'adiado',
    decisao: c.decided_at ? { conduta: c.decision as Conduta, conduta_nome: CONDUTAS[c.decision as Conduta], detalhe: c.decision_detail as string,
      consenso: c.consensus as boolean, divergencia: c.dissent as string | null, por: c.decided_by as string, em: c.decided_at as Date } : null,
    adiamento: c.status === 'adiado' ? { motivo: c.postpone_reason as string } : null,
    execucao: c.status !== 'discutido' ? null : c.implemented_at
      ? { situacao: 'executada' as const, nota: c.implemented_note as string, por: c.implemented_by as string, em: c.implemented_at as Date, prazo }
      : { situacao: (prazo! < new Date() ? 'atrasada' : 'pendente') as 'atrasada' | 'pendente', nota: null, por: null, em: null, prazo },
  };
}
export type Caso = ReturnType<typeof casoView>;

async function participantesDe(db: Db, ids: string[]) {
  if (!ids.length) return [];
  const { rows } = await db.query(
    `SELECT pr.id, pr.name, pr.kind, pr.council, s.name AS especialidade FROM professionals pr LEFT JOIN specialties s ON s.id = pr.specialty_id
      WHERE pr.id = ANY($1::uuid[]) ORDER BY pr.name`, [ids]);
  return rows.map((r: any) => ({ id: r.id as string, nome: r.name as string, categoria: r.kind as string, conselho: r.council as string | null, especialidade: r.especialidade as string | null }));
}

export async function ver(db: Db, id: string) {
  const { rows: [b] } = await db.query(`SELECT * FROM tumor_boards WHERE id = $1`, [id]);
  if (!b) throw notFound('Reunião');
  const { rows } = await db.query(`${CASO_SQL} WHERE c.board_id = $1 ORDER BY c.created_at`, [id]);
  return {
    id: b.id as string, codigo: b.code as string, titulo: b.title as string, data_hora: b.scheduled_at as Date, situacao: b.status as string,
    participantes: await participantesDe(db, b.participants), aberta: b.started_at ? { por: b.started_by as string, em: b.started_at as Date } : null,
    encerrada: b.closed_at ? { por: b.closed_by as string, em: b.closed_at as Date } : null, cancelamento: b.cancel_reason as string | null,
    casos: rows.map(casoView),
  };
}
export type Reuniao = Awaited<ReturnType<typeof ver>>;

export async function listar(db: Db, q: z.infer<typeof listaSchema>) {
  const filtro = q.situacao === 'proximas' ? `b.status IN ('agendada','em_andamento')` : q.situacao === 'realizadas' ? `b.status IN ('realizada','cancelada')` : 'true';
  const { rows } = await db.query(
    `SELECT b.id, b.code, b.title, b.scheduled_at, b.status, cardinality(b.participants) AS participantes,
            count(c.id)::int AS casos, count(c.id) FILTER (WHERE c.status = 'discutido')::int AS discutidos
       FROM tumor_boards b LEFT JOIN tumor_board_cases c ON c.board_id = b.id
      WHERE ${filtro} AND b.scheduled_at > now() - interval '1 year'
      GROUP BY b.id ORDER BY b.scheduled_at ${q.situacao === 'proximas' ? 'ASC' : 'DESC'} LIMIT 100`);
  const { rows: [k] } = await db.query(
    `SELECT count(*) FILTER (WHERE implemented_at IS NULL)::int AS pendentes,
            count(*) FILTER (WHERE implemented_at IS NULL AND decided_at < now() - make_interval(days => $1))::int AS atrasadas
       FROM tumor_board_cases WHERE status = 'discutido'`, [PRAZO_EXECUCAO_DIAS]);
  const { rows: [pa] } = await db.query(`SELECT count(*)::int AS n FROM tumor_board_cases WHERE status = 'pauta'`);
  return {
    reunioes: rows.map((r: any) => ({ id: r.id as string, codigo: r.code as string, titulo: r.title as string, data_hora: r.scheduled_at as Date,
      situacao: r.status as string, participantes: r.participantes as number, casos: r.casos as number, discutidos: r.discutidos as number })),
    contagem: { em_pauta: pa.n as number, execucao_pendente: k.pendentes as number, execucao_atrasada: k.atrasadas as number },
  };
}

/** Condutas decididas ainda sem execução registrada: as atrasadas primeiro. */
export async function pendentes(db: Db, q: z.infer<typeof pendentesSchema>) {
  const { rows } = await db.query(
    `${CASO_SQL} WHERE c.status = 'discutido' AND c.implemented_at IS NULL AND ($1::text IS NULL OR upper(p.medical_record) = upper($1))
      ORDER BY c.decided_at LIMIT 300`, [q.busca || null]);
  return { casos: rows.map(casoView) };
}

/** Os casos do paciente (para o prontuário). */
export async function doPaciente(db: Db, patientId: string) {
  const { rows } = await db.query(`${CASO_SQL} WHERE c.patient_id = $1 ORDER BY b.scheduled_at DESC`, [patientId]);
  return rows.map(casoView);
}

// ---------------------------------------------------------------- reunião

async function reuniaoParaAlterar(db: Db, id: string, aceita: string[]) {
  const { rows: [b] } = await db.query(`SELECT * FROM tumor_boards WHERE id = $1 FOR UPDATE`, [id]);
  if (!b) throw notFound('Reunião');
  if (!aceita.includes(b.status)) throw new AppError(409, 'REUNIAO_FECHADA', `A reunião está ${b.status.replace('_', ' ')}`);
  return b;
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof reuniaoSchema>) {
  const quando = new Date(b.data_hora);
  if (quando.getTime() < Date.now() - 86_400_000) throw new AppError(422, 'DATA_PASSADA', 'A reunião é marcada para hoje ou depois');
  const code = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO tumor_boards (tenant_id, code, title, scheduled_at, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, code, b.titulo, quando, ator(ctx)]);
  await audit(db, ctx, { entity: 'tumor_board', entityId: r.id, action: 'criacao', newStatus: 'agendada', diff: { codigo: code, titulo: b.titulo } });
  return ver(db, r.id);
}

export async function incluirCaso(db: Db, ctx: Ctx, boardId: string, b: z.infer<typeof casoSchema>) {
  const board = await reuniaoParaAlterar(db, boardId, ['agendada', 'em_andamento']);
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const { rows: [pr] } = await db.query(`SELECT active FROM professionals WHERE id = $1`, [b.apresentado_por]);
  if (!pr?.active) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'Quem apresenta o caso é um profissional ativo');
  const { rows: [emPauta] } = await db.query(
    `SELECT b.code FROM tumor_board_cases c JOIN tumor_boards b ON b.id = c.board_id WHERE c.patient_id = $1 AND c.status = 'pauta'`, [p.id]);
  if (emPauta) throw new AppError(409, 'JA_EM_PAUTA', `O paciente já está na pauta da reunião ${emPauta.code}`);
  const { rows: [c] } = await db.query(
    `INSERT INTO tumor_board_cases (tenant_id, board_id, patient_id, presenter_id, question, summary, cid, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, boardId, p.id, b.apresentado_por, b.pergunta, b.resumo, b.cid ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'tumor_board_case', entityId: c.id, action: 'pauta', newStatus: 'pauta', diff: { reuniao: board.code } });
  return ver(db, boardId);
}

export async function abrir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof abrirSchema>) {
  const board = await reuniaoParaAlterar(db, id, ['agendada']);
  const ids = [...new Set(b.participantes)];
  const ps = await participantesDe(db, ids);
  const { rows: inativos } = await db.query(`SELECT id FROM professionals WHERE id = ANY($1::uuid[]) AND NOT active`, [ids]);
  if (ps.length !== ids.length || inativos.length) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'Participantes são profissionais ativos do hospital');
  const medicos = new Set(ps.filter((x) => x.categoria === 'medico').map((x) => x.especialidade ?? x.id));
  if (ids.length < MIN_PARTICIPANTES || medicos.size < 2)
    throw new AppError(422, 'QUORUM', `A reunião precisa de ao menos ${MIN_PARTICIPANTES} participantes, com 2 médicos de especialidades diferentes`);
  await db.query(`UPDATE tumor_boards SET status = 'em_andamento', participants = $2, started_at = now(), started_by = $3 WHERE id = $1`, [id, ids, ator(ctx)]);
  await audit(db, ctx, { entity: 'tumor_board', entityId: id, action: 'abertura', oldStatus: 'agendada', newStatus: 'em_andamento',
    diff: { codigo: board.code, participantes: ps.map((x) => x.nome) } });
  return ver(db, id);
}

export async function encerrar(db: Db, ctx: Ctx, id: string) {
  const board = await reuniaoParaAlterar(db, id, ['em_andamento']);
  const { rows: adiados } = await db.query(
    `UPDATE tumor_board_cases SET status = 'adiado', postpone_reason = 'Não discutido nesta reunião' WHERE board_id = $1 AND status = 'pauta' RETURNING id`, [id]);
  await db.query(`UPDATE tumor_boards SET status = 'realizada', closed_at = now(), closed_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'tumor_board', entityId: id, action: 'encerramento', oldStatus: 'em_andamento', newStatus: 'realizada',
    diff: { codigo: board.code, adiados: adiados.length } });
  return ver(db, id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const board = await reuniaoParaAlterar(db, id, ['agendada']);
  await db.query(`UPDATE tumor_board_cases SET status = 'adiado', postpone_reason = $2 WHERE board_id = $1 AND status = 'pauta'`, [id, `Reunião cancelada: ${b.motivo}`.slice(0, 500)]);
  await db.query(`UPDATE tumor_boards SET status = 'cancelada', cancel_reason = $2 WHERE id = $1`, [id, b.motivo]);
  await audit(db, ctx, { entity: 'tumor_board', entityId: id, action: 'cancelamento', oldStatus: 'agendada', newStatus: 'cancelada', reason: b.motivo, diff: { codigo: board.code } });
  return ver(db, id);
}

// ---------------------------------------------------------------- caso

async function casoParaAlterar(db: Db, id: string) {
  const { rows: [c] } = await db.query(
    `SELECT c.id, c.status, c.board_id, c.implemented_at, b.status AS reuniao FROM tumor_board_cases c JOIN tumor_boards b ON b.id = c.board_id WHERE c.id = $1 FOR UPDATE OF c`, [id]);
  if (!c) throw notFound('Caso');
  return c;
}

export async function decidir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof decisaoSchema>) {
  const c = await casoParaAlterar(db, id);
  if (c.status !== 'pauta') throw new AppError(409, 'CASO_FECHADO', 'O caso já foi discutido ou adiado');
  if (c.reuniao !== 'em_andamento') throw new AppError(422, 'REUNIAO_NAO_ABERTA', 'A conduta é registrada com a reunião aberta (participantes definidos)');
  await db.query(
    `UPDATE tumor_board_cases SET status = 'discutido', decision = $2, decision_detail = $3, consensus = $4, dissent = $5, decided_at = now(), decided_by = $6 WHERE id = $1`,
    [id, b.conduta, b.detalhe, b.consenso, b.consenso ? null : b.divergencia, ator(ctx)]);
  await audit(db, ctx, { entity: 'tumor_board_case', entityId: id, action: 'decisao', oldStatus: 'pauta', newStatus: 'discutido', diff: { conduta: b.conduta, consenso: b.consenso } });
  return caso(db, id);
}

export async function adiar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const c = await casoParaAlterar(db, id);
  if (c.status !== 'pauta') throw new AppError(409, 'CASO_FECHADO', 'O caso já foi discutido ou adiado');
  await db.query(`UPDATE tumor_board_cases SET status = 'adiado', postpone_reason = $2 WHERE id = $1`, [id, b.motivo]);
  await audit(db, ctx, { entity: 'tumor_board_case', entityId: id, action: 'adiamento', oldStatus: 'pauta', newStatus: 'adiado', reason: b.motivo });
  return caso(db, id);
}

export async function executar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof execucaoSchema>) {
  const c = await casoParaAlterar(db, id);
  if (c.status !== 'discutido') throw new AppError(422, 'SEM_DECISAO', 'Só a conduta decidida tem execução');
  if (c.implemented_at) throw new AppError(409, 'JA_EXECUTADA', 'A execução já foi registrada');
  await db.query(`UPDATE tumor_board_cases SET implemented_at = now(), implemented_by = $2, implemented_note = $3 WHERE id = $1`, [id, ator(ctx), b.nota]);
  await audit(db, ctx, { entity: 'tumor_board_case', entityId: id, action: 'execucao', newStatus: 'executada' });
  return caso(db, id);
}

export async function caso(db: Db, id: string) {
  const { rows: [c] } = await db.query(`${CASO_SQL} WHERE c.id = $1`, [id]);
  if (!c) throw notFound('Caso');
  return casoView(c);
}

// ---------------------------------------------------------------- ata

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function ata(r: Reuniao, hospital: string, tz: string) {
  const quando = (d: Date | string) => new Date(d).toLocaleString('pt-BR', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' });
  const SIT: Record<string, string> = { pauta: 'em pauta', discutido: 'discutido', adiado: 'adiado' };
  const casos = r.casos.map((c, i) => `<h3>${i + 1}. ${esc(c.paciente.nome)} · prontuário ${esc(c.paciente.prontuario)}${c.cid ? ` · CID ${esc(c.cid)}` : ''}</h3>
<p><b>Apresentado por:</b> ${esc(c.apresentado_por.nome)} · <b>situação:</b> ${SIT[c.situacao]}</p>
<p><b>Pergunta:</b> ${esc(c.pergunta)}</p><p><b>Resumo:</b> ${esc(c.resumo)}</p>
${c.decisao ? `<p><b>Conduta:</b> ${esc(c.decisao.conduta_nome)}. ${esc(c.decisao.detalhe)}</p><p><b>${c.decisao.consenso ? 'Consenso' : 'Sem consenso'}</b>${c.decisao.divergencia ? `: ${esc(c.decisao.divergencia)}` : ''}</p>` : ''}
${c.adiamento ? `<p><b>Adiado:</b> ${esc(c.adiamento.motivo)}</p>` : ''}`).join('');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Ata ${esc(r.codigo)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:0 auto;padding:20px 16px 48px;color:#1f2933;background:#f7f9fa;line-height:1.5}
.muted{color:#5f6b76}h3{margin:22px 0 4px;font-size:1.02rem;border-top:1px solid #e3e8ec;padding-top:14px}p{margin:4px 0}${ESTILO_IMPRESSO}</style></head>
<body><div class="doc"><div class="muted">${esc(hospital)}</div><h1>Ata da reunião multidisciplinar</h1>
<p><b>${esc(r.titulo)}</b> · ${esc(r.codigo)} · ${esc(quando(r.data_hora))}${r.situacao === 'cancelada' ? ` · <b>CANCELADA</b>: ${esc(r.cancelamento)}` : ''}</p>
<p><b>Participantes:</b> ${r.participantes.map((p) => `${esc(p.nome)}${p.especialidade ? ` (${esc(p.especialidade)})` : ''}${p.conselho ? ` ${esc(p.conselho)}` : ''}`).join('; ') || 'não definidos'}</p>
${r.encerrada ? `<p class="muted">Encerrada em ${esc(quando(r.encerrada.em))} por ${esc(r.encerrada.por)}.</p>` : `<p class="muted">Reunião ${esc(r.situacao.replace('_', ' '))}: ata provisória.</p>`}
${casos || '<p class="muted">Sem casos.</p>'}
<p class="muted" style="margin-top:28px">Documento interno, com dados clínicos sigilosos. A conduta registrada orienta o médico assistente, que a discute com o paciente.</p></div>
<p class="muted small naoimprime">Imprima pelo navegador (Ctrl+P).</p></body></html>`;
}
