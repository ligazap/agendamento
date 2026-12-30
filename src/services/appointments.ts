import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, forbidden, notFound } from '../lib/errors.js';
import { fmtLocal, maskCpf, normalizePhone, weekdayLocal } from '../lib/format.js';
import { decodeSlot } from '../lib/slotToken.js';
import { audit, auditMany } from './audit.js';
import { abrirTerminalDoLeito } from './higienizacao.js';
import { getPreparo, getProcedure, getProtocol, occupancyMinutes, type Procedure, type TherapyProtocol } from './catalog.js';
import { evaluateCoverage, type FinancialStatus } from './financial.js';
import { diaLocal, requirements, reserve, settle, settlePorAgendamento } from './inventory.js';
import { enqueue } from './outbox.js';
import { resolvePatient, findPatients } from './patients.js';
import { notifyWaitlist } from './waitlist.js';
import { findSlots } from './availability.js';
import * as cotas from './cotas.js';
import * as reservas from './reservas.js';
import * as retorno from './retorno.js';
import * as faltas from './politicaFaltas.js';
import * as preReq from './preRequisitos.js';
import * as janela from './janelaAgendamento.js';
import * as acessibilidade from './acessibilidade.js';
import * as motivosCancel from './motivosCancelamento.js';
import * as obito from './registroObito.js';
import * as vagasProt from './vagasProtegidas.js';
import * as taxas from './taxaFalta.js';
import * as posProc from './orientacoesPos.js';
import * as limites from './limiteDiario.js';
import * as duplicidade from './duplicidade.js';
import * as restricao from './restricaoPaciente.js';
import * as limiteRemarc from './limiteRemarcacoes.js';
import * as responsaveis from './responsaveis.js';
import { canalDe } from '../lib/canal.js';
import * as intervalos from './intervaloExames.js';
import * as sessoes from './saldoSessoes.js';
import * as avisosAgenda from './avisosAgenda.js';
import * as limiteFuturo from './limiteFuturo.js';
import * as carencias from './carencias.js';
import * as prazoCancel from './prazoCancelamento.js';
import * as debito from './bloqueioDebito.js';
import { DOCS_SQL } from './documentosExigidos.js';
import { montarMensagem, unidadeNaMensagem } from './mensagemAgendamento.js';
import { garantirLink, linkDoPaciente, urlPublica } from './portalLink.js';
import * as acompanhante from './acompanhante.js';
import * as preparoConf from './preparoConfirmado.js';
import * as precaucaoSala from './precaucaoSala.js';
import * as latexSala from './latexSala.js';
import * as jejumHorario from './jejumHorario.js';
import * as contrasteRenal from './contrasteRenal.js';
import * as alergiaContraste from './alergiaContraste.js';
import * as segurancaRm from './segurancaRm.js';
import * as jejumDiabetico from './jejumDiabetico.js';
import * as anticoagulante from './anticoagulante.js';
import * as radiacaoAcum from './radiacaoAcumulada.js';
import * as salaEspera from './salaEspera.js';
import * as suspensaoMed from './suspensaoMedicamentos.js';
import * as glicemiaPet from './glicemiaPet.js';
import * as sedacao from './sedacao.js';
import * as sintomasResp from './sintomasRespiratorios.js';
import * as amamentacao from './amamentacao.js';
import * as recuperacao from './recuperacao.js';
import * as ordemExames from './ordemExames.js';
import * as acessoVenoso from './acessoVenoso.js';
import * as horarioChegada from './horarioChegada.js';
import * as vacinaPet from './vacinaPet.js';
import * as plaquetas from './plaquetas.js';
import * as radiofarmaco from './radiofarmaco.js';
import * as claustrofobia from './claustrofobia.js';
import * as neutropenia from './neutropenia.js';
import * as pesoPet from './pesoPet.js';
import * as quimioPet from './quimioPet.js';
import * as oxigenio from './oxigenio.js';
import * as dialiseExame from './dialiseExame.js';
import * as termoContraste from './termoContraste.js';
import * as captacaoPet from './captacaoPet.js';
import * as extravasamento from './extravasamento.js';
import * as proteseMamaria from './proteseMamaria.js';
import * as sensorGlicose from './sensorGlicose.js';
import * as controleQualidade from './controleQualidade.js';
import * as achadoIncidental from './achadoIncidental.js';
import * as marcapassoRm from './marcapassoRm.js';
import * as barioTc from './barioTc.js';
import * as iodoterapia from './iodoterapia.js';
import * as janelaMenstrual from './janelaMenstrual.js';
import * as jejumCrianca from './jejumCrianca.js';
import * as validadePedido from './validadePedido.js';
import * as hidratacao from './hidratacaoContraste.js';
import * as protocoloExame from './protocoloExame.js';
import * as lateralidade from './lateralidade.js';
import * as preparoIntestinal from './preparoIntestinal.js';
import * as transdutor from './transdutor.js';
import * as angioCoronaria from './angioCoronaria.js';
import * as tecnicoHabilitado from './tecnicoHabilitado.js';
import * as rtTimeout from './rtTimeout.js';
import * as anestesia from './anestesia.js';
import * as tatuagemRm from './tatuagemRm.js';
import * as cafeinaEstresse from './cafeinaEstresse.js';
import * as radiologistaContraste from './radiologistaContraste.js';
import * as exameInterrompido from './exameInterrompido.js';
import * as gestacaoRad from './gestacaoRadiacao.js';
import * as pesoEquip from './pesoEquipamento.js';

// =====================================================================================
// Schemas
// =====================================================================================
export const patientRefSchema = z.object({
  id: z.string().uuid().optional(),
  cpf: z.string().regex(/^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/, 'CPF inválido').optional(),
  telefone: z.string().min(10).optional(),
  prontuario: z.string().optional(),
  nome: z.string().min(3).optional(),
  data_nascimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  convenio_id: z.string().uuid().optional(),
  plano_id: z.string().uuid().optional(),
  carteirinha: z.string().optional(),
  carteirinha_validade: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).refine((p) => p.id || p.cpf || p.telefone || p.prontuario, 'Informe id, cpf, telefone ou prontuario');

export const createAppointmentSchema = z.object({
  slot_token: z.string().optional(),
  // ---- modo explícito (somente equipe: recepção/central) — ex.: encaixe
  procedimento_id: z.string().optional(),
  protocolo: z.string().optional(),
  inicio: z.string().datetime({ offset: true }).optional(),
  profissional_id: z.string().uuid().optional(),
  sala_id: z.string().uuid().optional(),
  equipamento_id: z.string().uuid().optional(),
  poltrona_id: z.string().uuid().optional(),
  // ----
  subtipo: z.enum(['primeira_consulta', 'retorno', 'parecer', 'encaixe']).optional(),
  encaixe_motivo: z.string().min(5).optional(),
  paciente: patientRefSchema,
  convenio_id: z.string().uuid().optional(),
  plano_id: z.string().uuid().optional(),
  aceita_particular: z.boolean().default(false),
  guia: z.object({ numero: z.string(), senha: z.string().optional(), validade: z.string().optional() }).optional(),
  ciclo: z.number().int().min(1).max(99).optional(),
  waitlist_id: z.string().uuid().optional(),
  reserva_id: z.string().uuid().optional(),   // reserva temporária da vaga (ADR-155)
  prerequisito_dispensa: z.string().trim().min(10).max(300).optional(),   // dispensa justificada do pré-requisito (ADR-161)
  intervalo_dispensa: z.string().trim().min(10).max(300).optional(),      // dispensa justificada do intervalo mínimo (ADR-169)
  limite_dispensa: z.string().trim().min(10).max(300).optional(),         // justificativa acima do limite diário do profissional (ADR-177)
  duplicidade_dispensa: z.string().trim().min(10).max(300).optional(),    // consulta a mais na mesma especialidade (ADR-180)
  restricao_dispensa: z.string().trim().min(10).max(300).optional(),      // fora da faixa de idade ou do sexo da agenda (ADR-181)
  observacoes: z.string().max(500).optional(),
  cirurgia: z.object({
    anestesia: z.string().optional(),
    lateralidade: z.enum(['direita', 'esquerda', 'bilateral', 'nao_se_aplica']).optional(),
    equipe: z.array(z.object({ profissional_id: z.string().uuid(),
      papel: z.enum(['auxiliar', 'anestesista', 'instrumentador', 'enfermeiro']) })).default([]),
  }).optional(),
});
export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;

/** Para o bot, toda ação sobre um agendamento exige o telefone (ou CPF) do titular. */
export const ownershipSchema = z.object({ telefone: z.string().optional(), cpf: z.string().optional() });
export const cancelSchema = ownershipSchema.extend({
  motivo: z.string().min(3).max(300).optional(),
  motivo_id: z.string().uuid().optional(),   // motivo padronizado (ADR-164)
}).refine((b) => b.motivo || b.motivo_id, { message: 'Informe o motivo', path: ['motivo'] });
export const rescheduleSchema = ownershipSchema.extend({ slot_token: z.string(), motivo: z.string().min(3).max(300) });
export const statusSchema = z.object({ status: z.enum(['em_atendimento', 'realizado', 'faltou']), motivo: z.string().max(300).optional() });
export const pharmaSchema = z.object({ status: z.enum(['validado', 'reprovado']), motivo: z.string().max(500).optional() });
export const authorizationSchema = z.object({
  status: z.enum(['autorizado', 'negado']),
  numero_guia: z.string().optional(), senha: z.string().optional(), validade: z.string().optional(),
  motivo: z.string().max(300).optional(),
});

const ACTIVE = ['agendado', 'confirmado', 'em_atendimento'];

// =====================================================================================
// Criação (núcleo transacional)
// =====================================================================================
interface ResolvedSlot {
  procedure: Procedure; protocol: TherapyProtocol | null;
  start: Date; end: Date;
  professionalId: string | null; roomId: string; equipmentId: string | null; chairId: string | null; bedId: string | null;
  viaToken: boolean;
}

/**
 * Memória de uma transação com vários agendamentos do mesmo paciente e recurso (ex.: frações da radioterapia):
 * guarda o que não muda entre eles (procedimento, sala, paciente, locks, regras do convênio). Nunca o estoque,
 * cujo saldo muda a cada reserva. Sem memória, cada chamada consulta o banco normalmente.
 */
export type Memo = Map<string, Promise<unknown>>;
const umaVez = <T>(memo: Memo | undefined, chave: string, f: () => Promise<T>): Promise<T> => {
  if (!memo) return f();
  if (!memo.has(chave)) memo.set(chave, f());
  return memo.get(chave) as Promise<T>;
};

async function resolveSlot(db: Db, ctx: Ctx, b: CreateAppointmentInput, memo?: Memo): Promise<ResolvedSlot> {
  if (b.slot_token) {
    const s = decodeSlot(b.slot_token, ctx.tenantId);
    const procedure = await getProcedure(db, s.pc);
    const protocol = s.tp ? await getProtocol(db, s.tp, procedure) : null;
    const start = new Date(s.s);
    const end = new Date(start.getTime() + occupancyMinutes(procedure, protocol) * 60_000);
    if (end.toISOString() !== new Date(s.e).toISOString())
      throw new AppError(409, 'SLOT_DESATUALIZADO', 'A duração do procedimento mudou; consulte a disponibilidade novamente');
    return { procedure, protocol, start, end, professionalId: s.pf, roomId: s.rm, equipmentId: s.eq, chairId: s.ch, bedId: s.bd, viaToken: true };
  }
  if (ctx.isBot) throw new AppError(400, 'SLOT_TOKEN_OBRIGATORIO', 'O agente deve agendar usando um slot_token obtido em /availability');
  if (!b.procedimento_id || !b.inicio || !b.sala_id)
    throw new AppError(400, 'VALIDACAO', 'Sem slot_token, informe procedimento_id, inicio e sala_id');
  const procedure = await umaVez(memo, `proc:${b.procedimento_id}`, () => getProcedure(db, b.procedimento_id!));
  const protocol = b.protocolo ? await getProtocol(db, b.protocolo, procedure) : null;
  if (procedure.appointment_type === 'medicacao' && !protocol)
    throw new AppError(422, 'PROTOCOLO_OBRIGATORIO', 'Informe o protocolo terapêutico da infusão');
  const room = await umaVez(memo, `sala:${b.sala_id}`, async () => (await db.query(`SELECT * FROM rooms WHERE id = $1 AND active`, [b.sala_id])).rows[0] as any);
  if (!room) throw notFound('Sala');
  if (room.kind !== procedure.room_kind)
    throw new AppError(422, 'SALA_INCOMPATIVEL', `${procedure.name} exige sala do tipo ${procedure.room_kind}`);
  const start = new Date(b.inicio);
  const end = new Date(start.getTime() + occupancyMinutes(procedure, protocol) * 60_000);
  let equipmentId = b.equipamento_id ?? null;
  if (!equipmentId && procedure.exam_modality)
    equipmentId = (await db.query(`SELECT id FROM equipments WHERE room_id = $1 AND modality = $2 AND active LIMIT 1`,
                                  [room.id, procedure.exam_modality])).rows[0]?.id ?? null;
  let chairId = b.poltrona_id ?? null;
  if (procedure.appointment_type === 'medicacao' && !chairId) {
    chairId = (await db.query(
      `SELECT ch.id FROM chairs ch WHERE ch.room_id = $1 AND ch.active AND ch.kind = $2
          AND cardinality(slot_conflicts('medicacao', NULL, ch.room_id, NULL, ch.id, $3, $4)) = 0
        ORDER BY ch.code LIMIT 1`, [room.id, protocol?.requires_bed ? 'leito' : 'poltrona', start, end])).rows[0]?.id ?? null;
    if (!chairId) throw new AppError(409, 'SLOT_INDISPONIVEL', 'Nenhuma poltrona/leito livre neste horário');
  }
  return { procedure, protocol, start, end, professionalId: b.profissional_id ?? null, roomId: room.id,
           equipmentId, chairId, bedId: null, viaToken: false };
}

/** Vagas livres do procedimento com o profissional no dia (para as cotas). */
export const livresDe = (db: Db, ctx: Ctx, p: Procedure) => async (professionalId: string, dia: string) =>
  cotas.capacidade(await findSlots(db, ctx, { procedure: p, protocol: null, professionalId, from: dia, to: dia, limit: 500, perDay: 500 }));

/** Lock pessimista nos recursos, sempre na mesma ordem (evita deadlock entre transações concorrentes). */
async function lockResources(db: Db, s: { professionalId: string | null; roomId: string; equipmentId: string | null; chairId: string | null }) {
  if (s.professionalId) await db.query(`SELECT id FROM professionals WHERE id = $1 FOR UPDATE`, [s.professionalId]);
  await db.query(`SELECT id FROM rooms WHERE id = $1 FOR UPDATE`, [s.roomId]);
  if (s.equipmentId) await db.query(`SELECT id FROM equipments WHERE id = $1 FOR UPDATE`, [s.equipmentId]);
  if (s.chairId) await db.query(`SELECT id FROM chairs WHERE id = $1 FOR UPDATE`, [s.chairId]);
}

export async function createAppointment(db: Db, ctx: Ctx, b: CreateAppointmentInput,
                                        opts: { rescheduledFrom?: string; ignoreId?: string; silent?: boolean; memo?: Memo; grupo?: EtapaDeGrupo; desfazerFalta?: boolean } = {}) {
  const r = await criarAgendamento(db, ctx, b, opts);
  return r.dto ?? getAppointment(db, ctx, r.id);
}

/**
 * Vários agendamentos na mesma transação (frações da radioterapia): reaproveita a memória entre eles e devolve só
 * id, protocolo e início dos silenciosos, sem remontar o agendamento completo.
 */
export async function createAppointmentResumo(db: Db, ctx: Ctx, b: CreateAppointmentInput, opts: { silent?: boolean; memo: Memo }) {
  const r = await criarAgendamento(db, ctx, b, opts);
  return r.dto ? { id: r.dto.id, protocolo: r.dto.protocolo, inicio: r.dto.inicio } : { id: r.id, protocolo: r.protocolo, inicio: r.inicio };
}

/** Etapa de jornada multidisciplinar: liga ao grupo e não acusa conflito do paciente com as outras etapas do mesmo grupo. */
export interface EtapaDeGrupo { id: string; irmaos: string[] }

async function criarAgendamento(db: Db, ctx: Ctx, b: CreateAppointmentInput,
                                opts: { rescheduledFrom?: string; ignoreId?: string; silent?: boolean; memo?: Memo; grupo?: EtapaDeGrupo; desfazerFalta?: boolean }) {
  const memo = opts.memo;
  // 1. Slot (token assinado ou modo explícito da equipe)
  const slot = await resolveSlot(db, ctx, b, memo);
  const p = slot.procedure;
  const subtype = b.subtipo ?? p.default_subtype;
  const isEncaixe = subtype === 'encaixe';

  // 2. Regras do canal
  if (ctx.isBot) {
    if (!p.bot_bookable) throw new AppError(403, 'REQUER_ATENDIMENTO_HUMANO', `${p.name} é agendado somente pela equipe.`);
    if (isEncaixe) throw new AppError(403, 'REQUER_ATENDIMENTO_HUMANO', 'Encaixe só pode ser feito pela recepção.');
    if (slot.start.getTime() < Date.now() + ctx.settings.bot_min_lead_hours * 3_600_000)
      throw new AppError(422, 'ANTECEDENCIA_INSUFICIENTE', `O agente só agenda com ${ctx.settings.bot_min_lead_hours}h de antecedência.`);
  }
  if (isEncaixe && !b.encaixe_motivo) throw new AppError(422, 'ENCAIXE_SEM_MOTIVO', 'Encaixe exige encaixe_motivo (justificativa).');
  if (isEncaixe && p.appointment_type !== 'consulta') throw new AppError(422, 'ENCAIXE_INVALIDO', 'Encaixe aplica-se a consultas.');
  if (['primeira_consulta', 'retorno', 'parecer'].includes(subtype) && p.appointment_type !== 'consulta')
    throw new AppError(422, 'SUBTIPO_INVALIDO', `Subtipo ${subtype} só se aplica a consultas.`);
  // Falta desfeita (ADR-597): o mesmo horário de hoje volta, mesmo que já tenha passado; a janela não se aplica.
  if (!opts.desfazerFalta && slot.start.getTime() < Date.now() - 5 * 60_000) throw new AppError(422, 'HORARIO_PASSADO', 'Horário no passado');
  // Janela de agendamento (ADR-163): o encaixe e as séries não seguem a janela.
  const serie = !!(memo || opts.grupo || opts.desfazerFalta);
  if (!isEncaixe && !serie) await janela.verificar(db, ctx, p, slot.start);
  // Vagas protegidas (ADR-173): o canal automático não marca o horário reservado pela equipe.
  if (!isEncaixe) await vagasProt.verificar(db, ctx, { professionalId: slot.professionalId, start: slot.start });
  // Hora-limite do jejum (ADR-225): vale também no encaixe.
  await jejumHorario.verificar(db, ctx, p.preparo_id, slot.start);

  // 3. Paciente (travado FOR UPDATE: serializa agendamentos simultâneos do mesmo paciente)
  const patient = await umaVez(memo, `paciente:${JSON.stringify(b.paciente)}`, () => resolvePatient(db, ctx, b.paciente));
  // Registro de óbito (ADR-172)
  await umaVez(memo, `obito:${patient.id}`, () => obito.verificar(db, patient.id));
  // Agendamento restrito (ADR-574): o bot e o portal não marcam nem remarcam; a equipe sim. O motivo fica interno.
  if (ctx.isBot && (await db.query(`SELECT 1 FROM patients_data WHERE id = $1 AND booking_restricted`, [patient.id])).rowCount)
    throw new AppError(422, 'AGENDAMENTO_RESTRITO', 'Para este paciente, o agendamento é feito pela recepção. Fale com a central de agendamento.');
  // Política de faltas (ADR-160): o canal automático não marca o paciente acima do limite; a remarcação segue.
  if (!opts.rescheduledFrom) await faltas.verificar(db, ctx, patient.id);

  // 4. Locks de agenda (valem até o fim da transação) + revalidação de conflitos (fonte única: slot_conflicts)
  await umaVez(memo, `locks:${slot.professionalId}:${slot.roomId}:${slot.equipmentId}:${slot.chairId}`, () => lockResources(db, slot));
  const conflicts: string[] = (await db.query(
    `SELECT slot_conflicts($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS c`,
    [p.appointment_type, slot.professionalId, slot.roomId, slot.equipmentId, slot.chairId, slot.start, slot.end,
     patient.id, isEncaixe, opts.ignoreId ?? null])).rows[0].c;
  // Consulta conjunta: as outras etapas do mesmo grupo ocupam o paciente no mesmo horário de propósito.
  if (conflicts.includes('paciente') && opts.grupo?.irmaos.length) {
    const { rows: [o] } = await db.query(
      `SELECT EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = $1 AND a.status IN ('agendado','confirmado','em_atendimento')
                         AND tstzrange(a.start_at, a.end_at) && tstzrange($2, $3) AND a.id <> ALL($4::uuid[])) AS outro`,
      [patient.id, slot.start, slot.end, opts.grupo.irmaos]);
    if (!o.outro) conflicts.splice(conflicts.indexOf('paciente'), 1);
  }
  if (conflicts.includes('paciente'))
    throw new AppError(409, 'PACIENTE_COM_CONFLITO', 'O paciente já possui outro agendamento neste horário.');
  if (conflicts.length)
    throw new AppError(409, 'SLOT_INDISPONIVEL', 'Este horário acabou de ser ocupado. Consulte a disponibilidade novamente.', { conflitos: conflicts });
  // Alergia a látex (ADR-227): o alérgico é o primeiro da sala no dia; com precaução, só em sala de isolamento.
  await latexSala.verificar(db, ctx, { patientId: patient.id, roomId: slot.roomId, start: slot.start, ignoreId: opts.ignoreId });
  // Precaução de contato (ADR-215): o paciente em precaução é o último da sala no dia; depois dele, só com a limpeza.
  await precaucaoSala.verificar(db, ctx, { patientId: patient.id, roomId: slot.roomId, start: slot.start, ignoreId: opts.ignoreId });
  // Lotação da sala de espera (ADR-235): vale também no encaixe.
  await salaEspera.verificar(db, { roomId: slot.roomId, start: slot.start, ignoreId: opts.ignoreId });
  // Sedação no exame (ADR-238): só num período com anestesista escalado e com vaga.
  await sedacao.verificar(db, { procedureId: slot.procedure.id, start: slot.start, ignoreId: opts.ignoreId });
  // Recuperação pós-sedação (ADR-241): um leito livre depois do exame sedado.
  await recuperacao.verificar(db, { procedureId: slot.procedure.id, end: slot.end, ignoreId: opts.ignoreId });
  await radiofarmaco.verificar(db, { procedureId: slot.procedure.id, start: slot.start, ignoreId: opts.ignoreId });   // ADR-247
  await quimioPet.verificar(db, ctx, { patientId: patient.id, procedureId: slot.procedure.id, start: slot.start });   // ADR-251
  await oxigenio.verificar(db, { patientId: patient.id, roomId: slot.roomId });   // ADR-252
  await dialiseExame.verificar(db, ctx, { patientId: patient.id, procedureId: slot.procedure.id, start: slot.start });   // ADR-253
  await captacaoPet.verificar(db, { procedureId: slot.procedure.id, start: slot.start, ignoreId: opts.ignoreId });   // ADR-255
  await proteseMamaria.verificar(db, { patientId: patient.id, procedureId: slot.procedure.id, equipmentId: slot.equipmentId, start: slot.start, end: slot.end, ignoreId: opts.ignoreId });   // ADR-258
  await controleQualidade.verificar(db, ctx, { equipmentId: slot.equipmentId, start: slot.start });   // ADR-260
  await marcapassoRm.verificar(db, { patientId: patient.id, procedureId: slot.procedure.id, start: slot.start, ignoreId: opts.ignoreId });   // ADR-263
  await barioTc.verificar(db, ctx, { patientId: patient.id, procedureId: slot.procedure.id, start: slot.start, ignoreId: opts.ignoreId });   // ADR-264
  await iodoterapia.verificar(db, ctx, { patientId: patient.id, start: slot.start });   // ADR-265
  await janelaMenstrual.verificar(db, ctx, { patientId: patient.id, procedureId: slot.procedure.id, start: slot.start });   // ADR-266
  await tatuagemRm.verificar(db, ctx, { patientId: patient.id, procedureId: slot.procedure.id, start: slot.start });   // ADR-267
  await radiologistaContraste.verificar(db, { procedureId: slot.procedure.id, start: slot.start });   // ADR-269
  await jejumCrianca.verificar(db, ctx, { patientId: patient.id, procedureId: slot.procedure.id, start: slot.start });   // ADR-274
  // Reserva temporária de vaga (ADR-155): outro paciente não agenda num horário reservado; o encaixe não é afetado.
  if (!isEncaixe) {
    const rec = { tipo: p.appointment_type, professionalId: slot.professionalId, roomId: slot.roomId, equipmentId: slot.equipmentId,
                  chairId: slot.chairId, start: slot.start, end: slot.end };
    if (b.reserva_id) await reservas.validarUso(db, b.reserva_id, rec, patient.id);
    const outras = await reservas.conflitantes(db, rec, b.reserva_id ?? null);
    if (outras.length) throw new AppError(409, 'HORARIO_RESERVADO', 'Este horário está reservado por alguns minutos para outro atendimento. Escolha outro horário.',
      { expira_em: outras[0].expires_at });
  } else if (b.reserva_id) throw new AppError(422, 'RESERVA_INVALIDA', 'Encaixe não usa reserva de vaga');

  // 5. Financeiro: cobertura, carteirinha, pendência
  // remarcação: o agendamento já feito mantém o valor de tabela (ADR-728)
  const { rows: [antes] } = opts.rescheduledFrom ? await db.query(`SELECT f.list_price::float AS valor, f.price_table_id FROM financial_records f JOIN appointments a ON a.id = f.appointment_id
     WHERE f.appointment_id = $1 AND f.list_price IS NOT NULL AND a.procedure_id = $2`, [opts.rescheduledFrom, p.id]) : { rows: [] as any[] };
  const cov = await evaluateCoverage(db, { tz: ctx.timezone, roomId: slot.roomId, mantido: antes ? { valor: antes.valor, tabelaId: antes.price_table_id } : null,
                                           procedure: p, insurerId: b.convenio_id, planId: b.plano_id, patient,
                                           startAt: slot.start, acceptParticular: b.aceita_particular, memo });
  if (cov.bloqueios.length) {
    const first = cov.bloqueios[0];
    throw new AppError(422, first.codigo, first.mensagem, { cobertura: { ...cov, tabela_id: undefined, valor_varia: undefined, regras_preco: undefined } });
  }
  // Cotas de vagas por convênio (ADR-146): o encaixe não ocupa vaga da grade.
  if (!isEncaixe && p.appointment_type === 'consulta' && slot.professionalId)
    await cotas.verificar(db, ctx, { procedure: p, professionalId: slot.professionalId, start: slot.start, ignoreId: opts.ignoreId,
      perfil: await cotas.perfil(db, cov, subtype), livres: livresDe(db, ctx, p) });
  // Pendência financeira: a regra do bloqueio por débito (ADR-200) ou, sem ela, a configuração geral
  cov.avisos.push(...debito.verificar(ctx, await umaVez(memo, `debito:${patient.id}`, () => debito.avaliar(db, ctx, patient.id))));
  // Carência do convênio (ADR-563): aviso para a equipe; não bloqueia (o convênio pode liberar)
  if (cov.tipo_pagamento === 'convenio' && cov.convenio && !serie)
    cov.avisos.push(...await carencias.avisos(db, ctx, { patientId: patient.id, insurerId: cov.convenio.id, planId: cov.plano?.id ?? null, tipo: p.appointment_type, start: slot.start }));
  let finStatus = cov.status_financeiro_inicial as FinancialStatus;
  if (finStatus === 'pendente_autorizacao' && b.guia?.senha && !ctx.isBot) finStatus = 'autorizado';
  // Taxa de falta e cancelamento tardio (ADR-175): o particular é avisado da política.
  if (finStatus.startsWith('particular')) { const av = await taxas.aviso(db, p.id); if (av) cov.avisos.push(av); }
  // Regra de retorno (ADR-159): o retorno dentro do prazo de uma consulta realizada não é cobrado.
  let returnOf: string | null = null;
  if (p.appointment_type === 'consulta' && subtype === 'retorno') {
    const rt = await retorno.avaliar(db, ctx, { patientId: patient.id, insurerId: cov.tipo_pagamento === 'convenio' ? cov.convenio?.id ?? null : null,
      specialtyId: p.specialty_id, professionalId: slot.professionalId, start: slot.start, ignoreId: opts.ignoreId });
    if (rt?.origem) {
      returnOf = rt.origem.id; finStatus = 'isento_coberto'; cov.valor_previsto = 0; cov.coparticipacao = 0;
      cov.avisos.push(`Retorno sem cobrança: consulta ${rt.origem.protocolo} de ${new Date(rt.origem.inicio).toLocaleDateString('pt-BR', { timeZone: ctx.timezone })} (prazo de ${rt.regra.dias} dias).`);
    } else if (rt) cov.avisos.push(`Retorno fora do prazo de ${rt.regra.dias} dias, ou a consulta de origem já teve o seu retorno: cobrado normalmente.`);
  }
  // Pré-requisitos de agendamento (ADR-161)
  const pre = await preReq.aplicar(db, ctx, { patientId: patient.id, procedureId: p.id, start: slot.start, ignoreId: opts.ignoreId,
    dispensa: b.prerequisito_dispensa, serie });
  cov.avisos.push(...pre.avisos);
  // Intervalo mínimo entre exames (ADR-169)
  const itv = await intervalos.aplicar(db, ctx, { patientId: patient.id, procedureId: p.id, start: slot.start, ignoreId: opts.ignoreId,
    dispensa: b.intervalo_dispensa, serie });
  cov.avisos.push(...itv.avisos);
  // Limite diário por profissional (ADR-177): o encaixe e as séries não seguem o limite.
  if (!isEncaixe && !serie)
    cov.avisos.push(...await limites.verificar(db, ctx, { professionalId: slot.professionalId, start: slot.start, ignoreId: opts.ignoreId, dispensa: b.limite_dispensa }));
  // Duplicidade por especialidade (ADR-180): o encaixe, as séries e a remarcação não contam.
  if (!isEncaixe && !serie)
    cov.avisos.push(...await duplicidade.verificar(db, ctx, { patientId: patient.id, specialtyId: p.specialty_id, tipo: p.appointment_type,
      start: slot.start, ignoreId: opts.ignoreId, dispensa: b.duplicidade_dispensa }));
  // Bloqueio por débito (ADR-200): as séries e a remarcação não contam.
  // Limite de marcações futuras (ADR-191): as séries, as jornadas e a remarcação (o próprio agendamento) não contam.
  if (!serie)
    cov.avisos.push(...await limiteFuturo.verificar(db, ctx, { patientId: patient.id, tipo: p.appointment_type, specialtyId: p.specialty_id ?? null, ignoreId: opts.ignoreId }));
  // Restrição de idade e sexo (ADR-181)
  cov.avisos.push(...await umaVez(memo, `restricao:${patient.id}:${p.id}:${slot.professionalId}`, () => restricao.verificar(db, ctx,
    { patientId: patient.id, procedureId: p.id, professionalId: slot.professionalId, start: slot.start, dispensa: b.restricao_dispensa })));
  // Avisos da agenda (ADR-187)
  { const dia = fmtLocal(slot.start, ctx.timezone).slice(0, 10).split('/').reverse().join('-');
    for (const a of await umaVez(memo, `avisos:${slot.professionalId}:${slot.roomId}:${dia}`, () => avisosAgenda.paraBusca(db, ctx,
      { profissionais: [slot.professionalId], salas: [slot.roomId], de: dia, ate: dia }))) cov.avisos.push(`Aviso da agenda: ${a.texto}`); }
  // Saldo de sessões autorizadas (ADR-170): só pelo convênio; com a guia, o agendamento já sai autorizado.
  let sessao: { id: string; guia: string } | null = null;
  if (cov.tipo_pagamento === 'convenio' && cov.convenio) {
    const v = await sessoes.vincular(db, { patientId: patient.id, procedureId: p.id, insurerId: cov.convenio.id,
      dia: diaLocal(slot.start, ctx.timezone), ignoreId: opts.ignoreId });
    if (v && 'id' in v) {
      sessao = v;
      if (finStatus === 'pendente_autorizacao') finStatus = 'autorizado';
      cov.avisos.push(`Guia ${v.guia}: sessão ${v.sessao} de ${v.sessoes}${v.restantes <= 2 ? ` (restam ${v.restantes}: solicite a renovação)` : ''}.`);
    } else if (v) {
      const msg = v.falta === 'esgotada' ? `As sessões autorizadas da guia ${v.guias.join(', ')} acabaram` : `A guia ${v.guias.join(', ')} está fora da validade nesta data`;
      if (ctx.isBot) throw new AppError(422, v.falta === 'esgotada' ? 'SESSOES_ESGOTADAS' : 'GUIA_VENCIDA', `${msg}. Fale com a central de agendamento para a nova autorização.`);
      cov.avisos.push(`${msg}: solicite nova autorização ao convênio.`);
    }
  }

  // 6. Agendamento (EXCLUDE gist é a última linha de defesa contra overbooking)
  const { rows: [ap] } = await db.query(
    `INSERT INTO appointments (tenant_id, protocol, type, subtype, patient_id, procedure_id, therapy_protocol_id, specialty_id,
        professional_id, room_id, equipment_id, chair_id, start_at, end_at, pharma_validation_status, encaixe_reason,
        source, created_by, cycle_number, notes, waitlist_id, rescheduled_from, group_id, return_of, reschedule_channel, session_authorization_id)
     VALUES ($1, next_protocol(), $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
     RETURNING *`,
    [ctx.tenantId, p.appointment_type, subtype, patient.id, p.id, slot.protocol?.id ?? null, p.specialty_id,
     slot.professionalId, slot.roomId, slot.equipmentId, slot.chairId, slot.start, slot.end,
     p.requires_pharma_validation ? 'pendente' : 'nao_aplicavel', b.encaixe_motivo ?? null,
     ctx.origin, `${ctx.actorName} (${ctx.role})`, b.ciclo ?? null, b.observacoes ?? null, b.waitlist_id ?? null,
     opts.rescheduledFrom ?? null, opts.grupo?.id ?? null, returnOf, opts.rescheduledFrom ? canalDe(ctx) : null, sessao?.id ?? null]);
  if (b.reserva_id) await reservas.consumir(db, b.reserva_id, ap.id);
  // Função renal antes do contraste (ADR-226): apto ou marcado com pendência (o check-in bloqueia).
  const renal = await contrasteRenal.aoMarcar(db, ctx, { appointmentId: ap.id, patientId: patient.id, preparoId: p.preparo_id, start: slot.start });
  if (renal) cov.avisos.push(renal);
  const hid = renal ? await hidratacao.aoMarcar(db, ap.id) : null;   // ADR-282
  if (hid) cov.avisos.push(hid);
  // Segurança dos exames (ADR-228 a 231): peso da mesa, alergia a contraste, questionário da ressonância, gestação.
  for (const av of [await pesoEquip.verificar(db, { patientId: patient.id, equipmentId: slot.equipmentId }),
    await alergiaContraste.aoMarcar(db, ctx, { appointmentId: ap.id, patientId: patient.id, preparoId: p.preparo_id }),
    await segurancaRm.aoMarcar(db, ctx, { appointmentId: ap.id, patientId: patient.id, modalidade: p.exam_modality, origemId: opts.rescheduledFrom }),
    await gestacaoRad.aviso(db, ctx, ap.id),
    // Diabético no jejum, anticoagulante e radiação acumulada (ADR-232 a 234).
    await jejumDiabetico.verificar(db, ctx, { patientId: patient.id, preparoId: p.preparo_id, start: slot.start }),
    await anticoagulante.aoMarcar(db, ctx, { appointmentId: ap.id, patientId: patient.id, procedureId: p.id }),
    await radiacaoAcum.aoMarcar(db, ctx, { appointmentId: ap.id, patientId: patient.id, modalidade: p.exam_modality, start: slot.start }),
    await suspensaoMed.aoMarcar(db, ctx, { appointmentId: ap.id, patientId: patient.id, preparoId: p.preparo_id }),   // ADR-236
    await glicemiaPet.aoMarcar(db, { patientId: patient.id, modalidade: p.exam_modality }),   // ADR-237
    await amamentacao.aoMarcar(db, ctx, { appointmentId: ap.id, patientId: patient.id, procedureId: p.id }),   // ADR-240
    await ordemExames.verificar(db, ctx, { appointmentId: ap.id, patientId: patient.id, procedureId: p.id, start: slot.start, ignoreId: opts.ignoreId }),   // ADR-242
    await acessoVenoso.aoMarcar(db, { patientId: patient.id, procedureId: p.id }),   // ADR-243
    await horarioChegada.aoMarcar(db, ctx, { procedureId: p.id, start: slot.start }),   // ADR-244
    await vacinaPet.aoMarcar(db, { patientId: patient.id, modalidade: p.exam_modality, start: slot.start }),   // ADR-245
    await plaquetas.aoMarcar(db, { procedureId: p.id }),   // ADR-246
    await claustrofobia.aoMarcar(db, { appointmentId: ap.id, patientId: patient.id, modalidade: p.exam_modality }),   // ADR-248
    await neutropenia.aoMarcar(db, { patientId: patient.id, tipo: p.appointment_type }),   // ADR-249
    await quimioPet.aoMarcar(db, ctx, { patientId: patient.id, tipo: p.appointment_type, start: slot.start }),   // ADR-251
    await oxigenio.aoMarcar(db, { patientId: patient.id }),   // ADR-252
    await dialiseExame.aoMarcar(db, ctx, { patientId: patient.id, preparoId: p.preparo_id, modalidade: p.exam_modality, start: slot.start }),   // ADR-253
    await termoContraste.aoMarcar(db, ctx, ap.id),   // ADR-254
    await extravasamento.aoMarcar(db, ctx, { appointmentId: ap.id, patientId: patient.id, preparoId: p.preparo_id }),   // ADR-257
    await proteseMamaria.aoMarcar(db, { patientId: patient.id, modalidade: p.exam_modality }),   // ADR-258
    await sensorGlicose.aoMarcar(db, { patientId: patient.id, modalidade: p.exam_modality }),   // ADR-259
    await achadoIncidental.aoMarcar(db, ctx, { appointmentId: ap.id, patientId: patient.id, procedureId: p.id }),   // ADR-261
    await marcapassoRm.aoMarcar(db, { patientId: patient.id, modalidade: p.exam_modality }),   // ADR-263
    await barioTc.aoMarcar(db, { procedureId: p.id }),   // ADR-264
    await janelaMenstrual.aoMarcar(db, ctx, { patientId: patient.id, procedureId: p.id, start: slot.start }),   // ADR-266
    await tatuagemRm.aoMarcar(db, { patientId: patient.id, modalidade: p.exam_modality }),   // ADR-267
    await cafeinaEstresse.aoMarcar(db, { procedureId: p.id }),   // ADR-268
    await exameInterrompido.aoMarcar(db, ctx, { appointmentId: ap.id, patientId: patient.id, procedureId: p.id }),   // ADR-270
    await jejumCrianca.aoMarcar(db, ctx, { patientId: patient.id, procedureId: p.id, start: slot.start }),   // ADR-274
    await validadePedido.aoMarcar(db, { tipo: p.appointment_type, insurerId: cov.tipo_pagamento === 'convenio' ? cov.convenio?.id ?? null : null }),   // ADR-275
    await protocoloExame.aoMarcar(db, { modalidade: p.exam_modality }),   // ADR-284
    await lateralidade.aoMarcar(db, { procedureId: p.id }),   // ADR-286
    await preparoIntestinal.aoMarcar(db, { procedureId: p.id }),   // ADR-291
    await transdutor.aoMarcar(db, { procedureId: p.id }),   // ADR-292
    await angioCoronaria.aoMarcar(db, { procedureId: p.id })]) if (av) cov.avisos.push(av);   // ADR-296

  // 7. Estoque: lock dos itens + reserva (rollback total se item crítico faltar)
  const { rows: [un] } = await db.query(`SELECT a.branch_id AS id, b.name FROM appointments a JOIN branches b ON b.id = a.branch_id WHERE a.id = $1`, [ap.id]);   // o saldo é o da unidade da sala (ADR-729)
  const reqs = await requirements(db, p.id, slot.protocol?.id ?? null, true, { data: diaLocal(slot.start, ctx.timezone), tz: ctx.timezone, agendamento: ap.id }, un.id);
  const stock = await reserve(db, ctx, ap.id, reqs, slot.start, un.name);
  if (stock.alertas.length)
    await db.query(`UPDATE appointments SET inventory_alerts = $2 WHERE id = $1`, [ap.id, JSON.stringify(stock.alertas)]);

  // 8. Registro financeiro
  await db.query(
    `INSERT INTO financial_records (tenant_id, appointment_id, patient_id, insurer_id, plan_id, status, guide_number,
        authorization_number, authorization_valid_until, amount_expected, copay_amount, warnings, price_table_id, list_price)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [ctx.tenantId, ap.id, patient.id, cov.convenio?.id ?? null, cov.plano?.id ?? null, finStatus,
     b.guia?.numero ?? sessao?.guia ?? null, ctx.isBot ? null : b.guia?.senha ?? null, b.guia?.validade ?? null,
     cov.valor_previsto, cov.coparticipacao, JSON.stringify(cov.avisos), cov.tabela_id ?? null, cov.valor_tabela ?? null]);

  // 9. Mapa cirúrgico: sala + RPA + equipe + leito/UTI pós-operatório
  if (p.appointment_type === 'cirurgia') await bookSurgery(db, ctx, ap, p, slot, b);

  // 10. Fila de espera atendida
  if (b.waitlist_id)
    await db.query(`UPDATE waitlist SET status = 'agendado', appointment_id = $2 WHERE id = $1 AND patient_id = $3`,
                   [b.waitlist_id, ap.id, patient.id]);

  // 11. Auditoria + eventos (outbox, mesma transação)
  await audit(db, ctx, { entity: 'appointment', entityId: ap.id, action: opts.rescheduledFrom ? 'reagendamento' : 'criacao',
    newStatus: 'agendado', reason: b.encaixe_motivo ?? b.observacoes,
    diff: { protocolo: ap.protocol, procedimento: p.code, inicio: slot.start, financeiro: finStatus, estoque: stock.status,
            ...(pre.dispensados.length ? { pre_requisito_dispensado: { exige: pre.dispensados, justificativa: b.prerequisito_dispensa } } : {}),
            ...(itv.dispensados.length ? { intervalo_dispensado: { com: itv.dispensados, justificativa: b.intervalo_dispensa } } : {}),
            ...(sessao ? { guia_sessoes: sessao.guia } : {}) } });
  // ex.: frações 2..N da radioterapia: sem uma mensagem de WhatsApp por sessão (e sem remontar o agendamento)
  if (opts.silent) return { id: ap.id as string, protocolo: ap.protocol as string, inicio: new Date(ap.start_at).toISOString(), dto: null };
  await garantirLink(db, ctx, patient.id);   // ADR-679: o aviso já sai com o portal
  const dto = await getAppointment(db, ctx, ap.id);
  if (ctx.isBot) dto.mensagem_whatsapp = dto._internal.mensagem;   // o telefone da conversa já foi conferido com o do paciente
  await enqueue(db, ctx.tenantId, opts.rescheduledFrom ? 'appointment.rescheduled' : 'appointment.created',
                webhookData(dto, { agendamento_anterior_id: opts.rescheduledFrom }));
  if (dto.preparo) await enqueue(db, ctx.tenantId, 'appointment.preparo', webhookData(dto));
  // bloco de teleconsulta da grade (ADR-613): a sala de vídeo e o link do paciente saem junto
  if (p.appointment_type === 'consulta' && await (await import('./agendaGrade.js')).blocoTeleconsulta(db, ctx, slot.professionalId, slot.roomId, slot.start)) {
    const tele = await import('./teleconsulta.js');
    const t = await tele.criar(db, ctx, { protocolo: ap.protocol, enviar_link: true }, urlPublica());
    return { id: dto.id, protocolo: dto.protocolo, inicio: dto.inicio, dto: { ...dto, teleconsulta: { id: t.id, link_paciente: t.link_paciente } } };
  }
  return { id: dto.id, protocolo: dto.protocolo, inicio: dto.inicio, dto };
}

async function bookSurgery(db: Db, ctx: Ctx, ap: any, p: Procedure, slot: ResolvedSlot, b: CreateAppointmentInput) {
  const opEnd = new Date(slot.start.getTime() + p.duration_minutes * 60_000);
  const rpaEnd = new Date(opEnd.getTime() + p.rpa_minutes * 60_000);
  const hasOpme = (await db.query(
    `SELECT 1 FROM procedure_items pi JOIN inventory_items i ON i.id = pi.inventory_item_id
      WHERE pi.procedure_id = $1 AND i.category = 'opme' LIMIT 1`, [p.id])).rowCount! > 0;
  const { rows: [sg] } = await db.query(
    `INSERT INTO surgeries (tenant_id, appointment_id, anesthesia_type, laterality, estimated_room_minutes, rpa_start, rpa_end, opme_required)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, ap.id, b.cirurgia?.anestesia ?? null, b.cirurgia?.lateralidade ?? null,
     p.duration_minutes + p.turnover_minutes, opEnd, rpaEnd, hasOpme]);
  const team = [{ profissional_id: slot.professionalId, papel: 'cirurgiao' }, ...(b.cirurgia?.equipe ?? [])]
    .filter((t) => t.profissional_id);
  for (const t of team) {
    if (t.papel !== 'cirurgiao') {
      // Membro da equipe não pode estar em outra cirurgia/consulta no mesmo período
      const busy = await db.query(
        `SELECT 1 FROM appointments a LEFT JOIN surgery_team st ON st.surgery_id IN (SELECT id FROM surgeries WHERE appointment_id = a.id)
          WHERE a.status = ANY($4) AND tstzrange(a.start_at, a.end_at) && tstzrange($2, $3) AND a.id <> $5
            AND (a.professional_id = $1 OR st.professional_id = $1) LIMIT 1`,
        [t.profissional_id, slot.start, slot.end, ACTIVE, ap.id]);
      if (busy.rowCount) throw new AppError(409, 'EQUIPE_INDISPONIVEL', `Profissional ${t.profissional_id} (${t.papel}) indisponível no horário`);
    }
    await db.query(`INSERT INTO surgery_team (tenant_id, surgery_id, professional_id, role) VALUES ($1,$2,$3,$4)`,
                   [ctx.tenantId, sg.id, t.profissional_id, t.papel]);
  }
  if (p.postop_bed_kind) {
    let bedId = slot.bedId;
    if (bedId) {
      await db.query(`SELECT id FROM beds WHERE id = $1 FOR UPDATE`, [bedId]);
      const taken = await db.query(
        `SELECT 1 FROM bed_reservations WHERE bed_id = $1 AND status <> 'liberado'
            AND period && tstzrange($2::timestamptz, $2::timestamptz + make_interval(days => $3))`, [bedId, rpaEnd, Math.max(p.postop_days, 1)]);
      if (taken.rowCount) bedId = null;
    }
    bedId ??= (await db.query(`SELECT free_bed($1, $2, $3, $4) AS id`, [p.postop_bed_kind, rpaEnd, p.postop_days, slot.roomId])).rows[0].id;
    if (!bedId) throw new AppError(409, 'LEITO_INDISPONIVEL', `Sem leito ${p.postop_bed_kind} disponível para o pós-operatório`);
    await db.query(
      `INSERT INTO bed_reservations (tenant_id, bed_id, appointment_id, period)
       VALUES ($1,$2,$3, tstzrange($4::timestamptz, $4::timestamptz + make_interval(days => $5)))`,
      [ctx.tenantId, bedId, ap.id, rpaEnd, Math.max(p.postop_days, 1)]);
  }
}

// =====================================================================================
// Leitura
// =====================================================================================
export async function getAppointment(db: Db, ctx: Ctx, id: string, lock = false) {
  const { rows: [a] } = await db.query(
    `SELECT a.*, p.name AS patient_name, p.cpf, p.medical_record, p.phone_whatsapp,
            pr.code AS proc_code, pr.name AS proc_name, pr.preparo_id,
            tp.code AS tp_code, tp.name AS tp_name,
            prof.name AS prof_name, r.name AS room_name, r.floor AS room_floor,
            CASE WHEN tem_unidades(a.tenant_id) THEN (SELECT json_build_object('id', un.id, 'nome', un.name, 'principal', un.is_main, 'endereco', un.address, 'telefone', un.phone) FROM branches un WHERE un.id = a.branch_id) END AS unidade,
            e.name AS eq_name, ch.code AS chair_code, sp.name AS specialty_name, ${DOCS_SQL} AS documentos,
            (SELECT json_build_object('situacao', CASE WHEN NOT pc.has_issues THEN 'ok' WHEN pc.reviewed_at IS NOT NULL THEN 'revisado' ELSE 'pendente' END,
                                      'em', pc.created_at, 'canal', pc.channel) FROM prechecks pc WHERE pc.appointment_id = a.id) AS pre_checkin,
            (SELECT s.guide_number FROM session_authorizations s WHERE s.id = a.session_authorization_id) AS guia_sessoes,
            EXISTS (SELECT 1 FROM telehealth_sessions t WHERE t.appointment_id = a.id AND t.status IN ('agendada','em_andamento')) AS teleconsulta,
            ar.minutes_before AS chegada_min, ar.reason AS chegada_motivo
       FROM appointments a
       LEFT JOIN LATERAL (SELECT minutes_before, reason FROM arrival_rules WHERE procedure_id = a.procedure_id AND active LIMIT 1) ar ON true
       JOIN patients p ON p.id = a.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id
       JOIN rooms r ON r.id = a.room_id
       LEFT JOIN therapy_protocols tp ON tp.id = a.therapy_protocol_id
       LEFT JOIN professionals prof ON prof.id = a.professional_id
       LEFT JOIN equipments e ON e.id = a.equipment_id
       LEFT JOIN chairs ch ON ch.id = a.chair_id
       LEFT JOIN specialties sp ON sp.id = a.specialty_id
      WHERE a.id = $1 ${lock ? 'FOR UPDATE OF a' : ''}`, [id]);
  if (!a) throw notFound('Agendamento');
  const fin = (await db.query(
    `SELECT f.*, i.name AS insurer_name, pl.name AS plan_name FROM financial_records f
       LEFT JOIN insurers i ON i.id = f.insurer_id LEFT JOIN insurance_plans pl ON pl.id = f.plan_id
      WHERE f.appointment_id = $1`, [id])).rows[0];
  const res = (await db.query(
    `SELECT i.code, i.name, i.category, r.quantity, r.status FROM inventory_reservations r
       JOIN inventory_items i ON i.id = r.inventory_item_id WHERE r.appointment_id = $1 ORDER BY i.code`, [id])).rows;
  const surgery = a.type === 'cirurgia' ? (await db.query(
    `SELECT s.*, (SELECT json_agg(json_build_object('nome', pf.name, 'papel', st.role)) FROM surgery_team st
                    JOIN professionals pf ON pf.id = st.professional_id WHERE st.surgery_id = s.id) AS equipe,
            (SELECT json_build_object('leito', b.code, 'tipo', b.kind, 'inicio', lower(br.period), 'fim', upper(br.period), 'status', br.status)
               FROM bed_reservations br JOIN beds b ON b.id = br.bed_id WHERE br.appointment_id = s.appointment_id
              ORDER BY br.created_at DESC LIMIT 1) AS leito
       FROM surgeries s WHERE s.appointment_id = $1`, [id])).rows[0] : null;
  const preparo = await getPreparo(db, a.preparo_id);
  const tz = ctx.timezone;
  // link do portal (ADR-679): na resposta, só recepção e admin; no WhatsApp, sempre (vai para o telefone do paciente)
  const portal = await linkDoPaciente(db, a.patient_id), veLink = ['recepcao', 'admin'].includes(ctx.role);
  const cfg = (ctx.settings ?? {}) as unknown as Record<string, unknown>;
  const mensagem = (link: string | null) => montarMensagem(a, preparo, fin, { tz, hospital: ctx.tenantName, ...unidadeNaMensagem(a.unidade, cfg), portal: link });
  const mensagemPaciente = mensagem(portal.link);

  return {
    id: a.id as string,
    protocolo: a.protocol as string,
    status: a.status as string,
    tipo: a.type as string,
    subtipo: a.subtype as string,
    grupo_id: (a.group_id ?? null) as string | null,
    paciente: {
      id: ctx.isBot ? undefined : a.patient_id,
      nome: a.patient_name, cpf: maskCpf(a.cpf), prontuario: a.medical_record,
      telefone: ctx.isBot ? undefined : a.phone_whatsapp,
    },
    procedimento: { codigo: a.proc_code, nome: a.proc_name },
    protocolo_terapeutico: a.tp_code ? { codigo: a.tp_code, nome: a.tp_name, ciclo: a.cycle_number } : null,
    especialidade: a.specialty_name,
    inicio: a.start_at.toISOString(), fim: a.end_at.toISOString(),
    inicio_local: fmtLocal(a.start_at, tz), dia_semana: weekdayLocal(a.start_at, tz),
    profissional: a.professional_id ? { id: a.professional_id, nome: a.prof_name } : null,
    local: { sala: a.room_name, andar: a.room_floor, equipamento: a.eq_name, poltrona: a.chair_code, unidade: (a.unidade?.nome ?? undefined) as string | undefined, unidade_id: (a.unidade?.id ?? undefined) as string | undefined },
    validacao_farmaceutica: a.pharma_validation_status,
    encaixe_motivo: a.encaixe_reason,
    cancelamento_motivo: a.cancel_reason,
    origem: a.source,
    confirmado_em: a.confirmed_at,
    financeiro: fin && {
      id: ctx.isBot ? undefined : fin.id,
      status: fin.status, convenio: fin.insurer_name ?? 'Particular', plano: fin.plan_name,
      guia: fin.guide_number, autorizacao: ctx.isBot ? undefined : fin.authorization_number,
      valor_previsto: ctx.isBot ? undefined : fin.amount_expected, coparticipacao: fin.copay_amount, avisos: fin.warnings,
    },
    estoque: { reservas: res.map((r) => ({ item: r.name, codigo: r.code, categoria: r.category, quantidade: r.quantity, status: r.status })),
               alertas: a.inventory_alerts },
    cirurgia: surgery && {
      status_mapa: surgery.map_status, anestesia: surgery.anesthesia_type, lateralidade: surgery.laterality,
      tempo_sala_min: surgery.estimated_room_minutes, rpa_inicio: surgery.rpa_start, rpa_fim: surgery.rpa_end,
      opme: surgery.opme_required, equipe: surgery.equipe, leito_pos_operatorio: surgery.leito,
    },
    preparo,
    documentos: (a.documentos ?? []) as { id: string; nome: string; obrigatorio: boolean }[],
    pre_checkin: (a.pre_checkin ?? null) as { situacao: string; em: string; canal: string } | null,
    guia_sessoes: (a.guia_sessoes ?? null) as string | null,
    acessibilidade: ctx.isBot ? undefined : await acessibilidade.dePaciente(db, a.patient_id),
    portal: veLink ? portal : undefined,
    mensagem_whatsapp: veLink || !portal.link ? mensagemPaciente : mensagem(null),
    criado_em: a.created_at,
    _internal: { portal, mensagem: mensagemPaciente, patient_id: a.patient_id, phone: a.phone_whatsapp, cpf: a.cpf, procedure_id: a.procedure_id,
                 responsavel: await responsaveis.paraMensagens(db, a.patient_id),
                 specialty_id: a.specialty_id, professional_id: a.professional_id, start_at: a.start_at, version: a.version },
  };
}
export type AppointmentDTO = Awaited<ReturnType<typeof getAppointment>>;

/** Payload enviado à plataforma de WhatsApp (contém o telefone para disparo). */
export function webhookData(dto: AppointmentDTO, extra: Record<string, unknown> = {}) {
  // as necessidades de acessibilidade (ADR-162) ficam no hospital: não vão no evento para o LigaZap
  const { _internal, acessibilidade: _a, portal: _p, ...pub } = dto;
  // o responsável que recebe as mensagens (ADR-166), quando houver
  return { ...pub, mensagem_whatsapp: _internal.mensagem, ...(_internal.portal.link ? { portal: { link: _internal.portal.link } } : {}), paciente: { ...pub.paciente, telefone: _internal.phone }, ...(_internal.responsavel ? { responsavel: _internal.responsavel } : {}), ...extra };
}

export function publicView(dto: AppointmentDTO) {
  const { _internal, ...pub } = dto;
  return pub;
}

export async function listByPatient(db: Db, ctx: Ctx, q: { telefone?: string; cpf?: string; prontuario?: string; incluir_passados?: boolean }) {
  const patients = await findPatients(db, q);
  if (!patients.length) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', 'Nenhum paciente encontrado com os dados informados');
  const out = [];
  for (const p of patients) {
    const { rows } = await db.query(
      `SELECT id FROM appointments WHERE patient_id = $1
          AND ($2 OR (start_at >= now() - interval '1 day' AND status IN ('agendado','confirmado','em_atendimento')))
        ORDER BY start_at LIMIT 50`, [p.id, !!q.incluir_passados]);
    const ags = [];
    for (const r of rows) {
      const d = publicView(await getAppointment(db, ctx, r.id));
      ags.push(ctx.isBot ? { ...d, preparo: d.preparo ? { titulo: d.preparo.titulo } : null, mensagem_whatsapp: undefined } : d);
    }
    out.push({
      paciente: { id: ctx.isBot ? undefined : p.id, nome: p.name, cpf: maskCpf(p.cpf), prontuario: p.medical_record,
                  convenio_id: p.insurer_id, plano_id: p.plan_id },
      agendamentos: ags,
    });
  }
  return { pacientes: out };
}

// =====================================================================================
// Transições de status
// =====================================================================================
export async function assertOwnership(db: Db, ctx: Ctx, dto: AppointmentDTO, o: { telefone?: string; cpf?: string }) {
  if (!ctx.isBot) return;
  const okPhone = o.telefone && dto._internal.phone === normalizePhone(o.telefone);
  const okCpf = o.cpf && dto._internal.cpf === o.cpf.replace(/\D/g, '');
  // o telefone de um responsável ativo do paciente também vale (ADR-166)
  if (!okPhone && !okCpf && !(o.telefone && await responsaveis.telefoneAutorizado(db, dto._internal.patient_id, o.telefone)))
    throw forbidden('Agendamento não pertence ao paciente desta conversa (informe telefone ou cpf do titular).');
}

const TRANSITIONS: Record<string, string[]> = {
  agendado: ['confirmado', 'em_atendimento', 'realizado', 'faltou', 'cancelado', 'reagendado'],
  confirmado: ['em_atendimento', 'realizado', 'faltou', 'cancelado', 'reagendado'],
  em_atendimento: ['realizado'],
};
function assertTransition(from: string, to: string) {
  if (!TRANSITIONS[from]?.includes(to))
    throw new AppError(409, 'TRANSICAO_INVALIDA', `Não é possível passar de '${from}' para '${to}'`);
}

async function setStatus(db: Db, id: string, status: string, extra: Record<string, unknown> = {}) {
  const cols = Object.keys(extra);
  await db.query(
    `UPDATE appointments SET status = $2, version = version + 1 ${cols.map((c, i) => `, ${c} = $${i + 3}`).join('')} WHERE id = $1`,
    [id, status, ...cols.map((c) => extra[c])]);
}

export async function confirmAppointment(db: Db, ctx: Ctx, id: string, o: z.infer<typeof ownershipSchema>) {
  const dto = await getAppointment(db, ctx, id, true);
  await assertOwnership(db, ctx, dto, o);
  if (dto.status === 'confirmado') return { ...publicView(dto), ja_confirmado: true };
  assertTransition(dto.status, 'confirmado');
  if (new Date(dto.inicio) < new Date()) throw new AppError(422, 'HORARIO_PASSADO', 'Agendamento já passou');
  await setStatus(db, id, 'confirmado', { confirmed_at: new Date() });
  await audit(db, ctx, { entity: 'appointment', entityId: id, action: 'confirmacao', oldStatus: dto.status, newStatus: 'confirmado',
                         reason: (ctx.role as string) === 'paciente' ? 'Paciente confirmou presença pelo portal' : ctx.isBot ? 'Paciente confirmou presença via WhatsApp' : 'Confirmado pela recepção' });
  const out = await getAppointment(db, ctx, id);
  await enqueue(db, ctx.tenantId, 'appointment.confirmed', webhookData(out));
  return publicView(out);
}

interface Liberar {
  id: string; status: string; type: string; procedure_id: string; specialty_id: string | null;
  professional_id: string | null; start_at: Date; procedure_name: string;
}

/** Libera agenda, estorna estoque, cancela financeiro, libera leito e avisa a fila de espera. */
export async function releaseAppointment(db: Db, ctx: Ctx, dto: AppointmentDTO, newStatus: 'cancelado' | 'faltou' | 'reagendado', reason: string,
                                         opts: { semFila?: boolean } = {}) {
  return liberar(db, ctx, [{ id: dto.id, status: dto.status, type: dto.tipo, procedure_id: dto._internal.procedure_id,
    specialty_id: dto._internal.specialty_id, professional_id: dto._internal.professional_id,
    start_at: dto._internal.start_at, procedure_name: dto.procedimento.nome }], newStatus, reason, opts);
}

/** Mesma liberação para vários agendamentos (ex.: suspensão de plano), com um número fixo de idas ao banco. */
export async function releaseAppointments(db: Db, ctx: Ctx, ids: string[], newStatus: 'cancelado' | 'faltou' | 'reagendado', reason: string) {
  if (!ids.length) return { estornos: 0, notified: 0 };
  const { rows } = await db.query(
    `SELECT a.id, a.status, a.type, a.procedure_id, a.specialty_id, a.professional_id, a.start_at, p.name AS procedure_name
       FROM appointments a JOIN procedures p ON p.id = a.procedure_id
      WHERE a.id = ANY($1::uuid[]) ORDER BY a.start_at, a.id FOR UPDATE OF a`, [ids]);
  return liberar(db, ctx, rows, newStatus, reason);
}

async function liberar(db: Db, ctx: Ctx, alvos: Liberar[], newStatus: 'cancelado' | 'faltou' | 'reagendado', reason: string,
                       opts: { semFila?: boolean } = {}) {
  const ids = alvos.map((a) => a.id);
  // status, financeiro, leitos e mapa cirúrgico numa ida; devolve os leitos que estavam ocupados
  const { rows: ocupados } = await db.query(
    `WITH ap AS (UPDATE appointments SET status = $2::text::appointment_status, version = version + 1,
                        cancel_reason = CASE WHEN $2::text = 'faltou' THEN cancel_reason ELSE $3 END
                  WHERE id = ANY($1::uuid[]))
        , fin AS (UPDATE financial_records SET status = 'cancelado'
                   WHERE appointment_id = ANY($1::uuid[]) AND status NOT IN ('faturado','particular_pago'))
        , cir AS (UPDATE surgeries SET map_status = 'suspenso' WHERE appointment_id = ANY($1::uuid[]))
        , tel AS (UPDATE telehealth_sessions SET status = 'cancelada', cancel_reason = left('Consulta ' || $2::text || ': ' || coalesce($3, ''), 300)
                   WHERE appointment_id = ANY($1::uuid[]) AND status = 'agendada')
        , br AS (SELECT id, bed_id, status FROM bed_reservations WHERE appointment_id = ANY($1::uuid[]) FOR UPDATE)
        , lib AS (UPDATE bed_reservations x SET status = 'liberado' FROM br WHERE x.id = br.id)
     SELECT id, bed_id FROM br WHERE status = 'ocupado'`, [ids, newStatus, reason]);
  const { total: estornos, porAgendamento } = await settlePorAgendamento(db, ctx, ids, 'estorno');
  // leito que estava ocupado precisa de limpeza terminal antes de receber outro paciente
  for (const o of ocupados) await abrirTerminalDoLeito(db, ctx, o.bed_id, o.id);
  await auditMany(db, ctx, alvos.map((a) => ({ entity: 'appointment', entityId: a.id, action: newStatus, oldStatus: a.status, newStatus, reason,
                                                diff: { estoque_estornado_itens: porAgendamento.get(a.id) ?? 0 } })));
  let notified = 0;
  // a vaga cedida (ADR-202) passa direto para o novo paciente: não vai para a fila
  let futuros = opts.semFila ? [] : alvos.filter((a) => new Date(a.start_at) > new Date());
  if (futuros.length > 1) {
    // em lote, só percorre a fila se houver alguém aguardando um desses tipos
    const { rows: [f] } = await db.query(
      `SELECT EXISTS (SELECT 1 FROM waitlist WHERE status = 'aguardando' AND type::text = ANY($1::text[])) AS tem`,
      [[...new Set(futuros.map((a) => a.type))]]);
    if (!f.tem) futuros = [];
  }
  for (const a of futuros)
    notified += await notifyWaitlist(db, ctx, { id: a.id, type: a.type, procedure_id: a.procedure_id, specialty_id: a.specialty_id,
      professional_id: a.professional_id, start_at: new Date(a.start_at), procedure_name: a.procedure_name });
  return { estornos, notified };
}

export async function cancelAppointment(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelSchema>) {
  const dto = await getAppointment(db, ctx, id, true);
  await assertOwnership(db, ctx, dto, b);
  if (dto.status === 'cancelado') return { ...publicView(dto), ja_cancelado: true };
  assertTransition(dto.status, 'cancelado');
  await prazoCancel.verificar(db, ctx, dto, 'cancelamento');   // prazo por especialidade ou tipo (ADR-193)
  // Motivo padronizado (ADR-164): o texto livre continua; sem ele, vale o nome do motivo.
  const padrao = b.motivo_id ? await motivosCancel.validar(db, b.motivo_id) : null;
  const motivo = b.motivo ?? padrao!.name;
  const finAntes = dto.financeiro?.status;
  const r = await releaseAppointment(db, ctx, dto, 'cancelado', motivo);
  await motivosCancel.registrar(db, ctx, id, padrao?.id ?? null);
  // Taxa de cancelamento tardio (ADR-175)
  const taxa = await taxas.aplicar(db, ctx, { appointmentId: id, patientId: dto._internal.patient_id, procedureId: dto._internal.procedure_id,
    start: new Date(dto.inicio), financeiro: finAntes, tipo: 'cancelamento_tardio', categoriaMotivo: padrao?.category ?? null });
  const out = await getAppointment(db, ctx, id);
  await enqueue(db, ctx.tenantId, 'appointment.cancelled', webhookData(out, { motivo, ...(taxa ? { taxa: { valor: taxa.valor, mensagem: taxa.mensagem } } : {}) }));
  return { ...publicView(out), estoque_estornado_itens: r.estornos, fila_espera_notificados: r.notified, taxa };
}

export async function rescheduleAppointment(db: Db, ctx: Ctx, id: string, b: z.infer<typeof rescheduleSchema>) {
  const old = await getAppointment(db, ctx, id, true);
  await assertOwnership(db, ctx, old, b);
  assertTransition(old.status, 'reagendado');
  // Limite de remarcações pelo bot e pelo portal (ADR-165)
  await limiteRemarc.verificar(db, ctx, id);
  await prazoCancel.verificar(db, ctx, old, 'reagendamento');
  const fin = (await db.query(`SELECT * FROM financial_records WHERE appointment_id = $1`, [id])).rows[0];
  const { rows: [ap] } = await db.query(`SELECT * FROM appointments WHERE id = $1`, [id]);
  // Libera o horário antigo ANTES (mesma transação): se o novo falhar, tudo volta.
  await releaseAppointment(db, ctx, old, 'reagendado', b.motivo);
  const created = await createAppointment(db, ctx, {
    slot_token: b.slot_token,
    paciente: { id: old._internal.patient_id, cpf: old._internal.cpf ?? undefined, prontuario: old.paciente.prontuario ?? undefined },
    subtipo: ['primeira_consulta', 'retorno', 'parecer'].includes(ap.subtype) ? ap.subtype : undefined,
    convenio_id: fin?.insurer_id ?? undefined, plano_id: fin?.plan_id ?? undefined,
    aceita_particular: fin?.status?.startsWith('particular') ?? false, ciclo: ap.cycle_number ?? undefined,
    guia: fin?.guide_number ? { numero: fin.guide_number, senha: fin.authorization_number ?? undefined } : undefined,
    observacoes: `Reagendado de ${old.protocolo}: ${b.motivo}`,
  }, { rescheduledFrom: id, ignoreId: id });
  // Autorização obtida para o agendamento original é aproveitada
  if (fin?.status === 'autorizado')
    await db.query(`UPDATE financial_records SET status = 'autorizado', authorization_number = $2 WHERE appointment_id = $1`,
                   [created.id, fin.authorization_number]);
  return { agendamento_anterior: { id, protocolo: old.protocolo, status: 'reagendado' }, novo_agendamento: publicView(await getAppointment(db, ctx, created.id)) };
}

/** Recepção/enfermagem: check-in, realização (baixa de estoque + faturamento), falta. */
/** Só o e2e (no mesmo processo) liga isto, para os cenários que agendam em dias futuros; não há variável de ambiente. ADR-520 */
export const regraRealizado = { liberarFuturo: false };

/** opts: semAviso não manda mensagem ao paciente e semTaxa não lança a taxa de falta (desfecho de dias atrás, ADR-709). */
export async function changeStatus(db: Db, ctx: Ctx, id: string, b: z.infer<typeof statusSchema>, opts: { semAviso?: boolean; semTaxa?: boolean } = {}) {
  const dto = await getAppointment(db, ctx, id, true);
  // "Realizado" num dia futuro liberaria o horário para outro paciente (o atendimento não aconteceu): só a partir do dia
  // do agendamento; no próprio dia vale antes da hora (consulta adiantada). ADR-520
  if (b.status === 'realizado' && !regraRealizado.liberarFuturo) {
    const { rows: [f] } = await db.query(
      `SELECT ($1::timestamptz AT TIME ZONE $2)::date > (now() AT TIME ZONE $2)::date AS futuro`, [dto.inicio, ctx.timezone]);
    if (f.futuro) throw new AppError(422, 'REALIZADO_NO_FUTURO', 'Só dá para marcar como realizado a partir do dia do atendimento.');
  }
  assertTransition(dto.status, b.status);
  if (b.status === 'em_atendimento') await acompanhante.exigirNoCheckin(db, id);   // acompanhante obrigatório (ADR-212)
  if (b.status === 'em_atendimento') await preparoConf.exigirNoCheckin(db, id);    // preparo confirmado (ADR-214)
  if (b.status === 'em_atendimento') await contrasteRenal.exigirNoCheckin(db, id); // função renal antes do contraste (ADR-226)
  if (b.status === 'em_atendimento') await hidratacao.exigirNoCheckin(db, id);     // hidratação antes do contraste (ADR-282)
  if (b.status === 'em_atendimento') {                                              // segurança dos exames (ADR-228 a 230)
    await alergiaContraste.exigirNoCheckin(db, id);
    await segurancaRm.exigirNoCheckin(db, id);
    await gestacaoRad.exigirNoCheckin(db, ctx.timezone, id);
    await anticoagulante.exigirNoCheckin(db, id);      // ADR-233
    await radiacaoAcum.exigirNoCheckin(db, id);        // ADR-234
    await suspensaoMed.exigirNoCheckin(db, id);        // ADR-236
    await glicemiaPet.exigirNoCheckin(db, id);         // ADR-237
    await sintomasResp.exigirNoCheckin(db, id);        // ADR-239
    await amamentacao.exigirNoCheckin(db, id);         // ADR-240
    await vacinaPet.exigirNoCheckin(db, id);           // ADR-245
    await plaquetas.exigirNoCheckin(db, id);           // ADR-246
    await claustrofobia.exigirNoCheckin(db, id);       // ADR-248
    await neutropenia.exigirNoCheckin(db, id);         // ADR-249
    await pesoPet.exigirNoCheckin(db, id);             // ADR-250
    await termoContraste.exigirNoCheckin(db, ctx.timezone, id);   // ADR-254
    await sensorGlicose.exigirNoCheckin(db, id);       // ADR-259
    await controleQualidade.exigirNoCheckin(db, ctx.timezone, id);   // ADR-260
    await cafeinaEstresse.exigirNoCheckin(db, id);    // ADR-268
    await validadePedido.exigirNoCheckin(db, ctx, id);    // ADR-275
    await protocoloExame.exigirNoCheckin(db, id);    // ADR-284
    await lateralidade.exigirNoCheckin(db, id);      // ADR-286
    await preparoIntestinal.exigirNoCheckin(db, id); // ADR-291
    await transdutor.exigirNoCheckin(db, id);        // ADR-292
    await angioCoronaria.exigirNoCheckin(db, id);    // ADR-296
  }
  if (b.status === 'em_atendimento' && dto.tipo === 'medicacao' && dto.validacao_farmaceutica !== 'validado')
    throw new AppError(422, 'VALIDACAO_FARMACEUTICA_PENDENTE', 'Infusão só pode iniciar após validação farmacêutica da prescrição.');
  if (b.status === 'realizado' && dto.tipo === 'medicacao') {
    const { rows: [em] } = await db.query(
      `SELECT i.drug FROM drug_administrations d JOIN chemo_prescription_items i ON i.id = d.prescription_item_id
        WHERE d.appointment_id = $1 AND d.status = 'em_andamento' LIMIT 1`, [id]);
    if (em) throw new AppError(422, 'ADMINISTRACAO_EM_ANDAMENTO', `${em.drug} ainda está em infusão: conclua ou interrompa na aba Enfermagem antes de dar alta`);
  }
  if (b.status === 'faltou') {
    const finAntes = dto.financeiro?.status;
    const r = await releaseAppointment(db, ctx, dto, 'faltou', b.motivo ?? 'Paciente não compareceu');
    // Taxa de falta (ADR-175)
    const taxa = opts.semTaxa ? null : await taxas.aplicar(db, ctx, { appointmentId: id, patientId: dto._internal.patient_id, procedureId: dto._internal.procedure_id,
      start: new Date(dto.inicio), financeiro: finAntes, tipo: 'falta' });
    const out = await getAppointment(db, ctx, id);
    // mensagem da falta (ADR-345): a resposta do paciente vai para a busca ativa pelo LigaZap
    const nomeF = String(out.paciente?.nome ?? '').split(' ')[0];
    const msgFalta = [`Olá${nomeF ? `, ${nomeF}` : ''}! Sentimos a sua falta em ${out.procedimento?.nome} (${out.inicio_local}, protocolo ${out.protocolo}).`,
      ...(taxa?.mensagem ? [taxa.mensagem] : []), 'Responda aqui para remarcar ou contar o que aconteceu.'].join('\n');
    if (!opts.semAviso) await enqueue(db, ctx.tenantId, 'appointment.no_show', webhookData(out, { ...(taxa ? { taxa: { valor: taxa.valor, mensagem: taxa.mensagem } } : {}), mensagem_whatsapp: msgFalta }));
    return { ...publicView(out), fila_espera_notificados: r.notified, taxa };
  }
  if (b.status === 'realizado') await tecnicoHabilitado.exigirNoRealizado(db, id);   // técnico habilitado (ADR-290)
  if (b.status === 'realizado') await rtTimeout.exigirAntesDaSessao(db, id);         // time-out de posicionamento na radioterapia (ADR-670)
  if (b.status === 'realizado') await anestesia.exigirNoRealizado(db, id);           // ficha encerrada e alta da recuperação (ADR-677)
  await setStatus(db, id, b.status);
  if (b.status === 'realizado') {
    await settle(db, ctx, id, 'baixa');
    await db.query(
      `UPDATE financial_records SET status = 'faturado', billed_at = now() WHERE appointment_id = $1 AND status IN ('autorizado','isento_coberto')`, [id]);
    await db.query(
      `UPDATE financial_records SET warnings = warnings || '["Realizado sem autorização da operadora: risco de glosa"]'::jsonb
        WHERE appointment_id = $1 AND status = 'pendente_autorizacao'`, [id]);
    await db.query(`UPDATE surgeries SET map_status = 'finalizado' WHERE appointment_id = $1`, [id]);
  }
  if (b.status === 'em_atendimento') await db.query(`UPDATE surgeries SET map_status = 'em_sala' WHERE appointment_id = $1`, [id]);
  await audit(db, ctx, { entity: 'appointment', entityId: id, action: b.status, oldStatus: dto.status, newStatus: b.status, reason: b.motivo });
  const out = await getAppointment(db, ctx, id);
  if (b.status === 'realizado' && !opts.semAviso) {
    await enqueue(db, ctx.tenantId, 'appointment.completed', webhookData(out));
    // Orientações pós-procedimento (ADR-176)
    const pos = await posProc.enviar(db, ctx, id, 'automatico');
    if (pos) return { ...publicView(out), orientacoes_pos: pos };
  }
  return publicView(out);
}

export async function pharmaValidate(db: Db, ctx: Ctx, id: string, b: z.infer<typeof pharmaSchema>) {
  const dto = await getAppointment(db, ctx, id, true);
  if (dto.validacao_farmaceutica === 'nao_aplicavel') throw new AppError(422, 'NAO_APLICAVEL', 'Agendamento não exige validação farmacêutica');
  if (!ACTIVE.includes(dto.status)) throw new AppError(409, 'TRANSICAO_INVALIDA', `Agendamento ${dto.status}`);
  if (b.status === 'reprovado' && !b.motivo) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'Reprovação exige motivo');
  await db.query(`UPDATE appointments SET pharma_validation_status = $2, pharma_validated_by = $3, pharma_validated_at = now(),
                    version = version + 1 WHERE id = $1`, [id, b.status, ctx.actorName]);
  await audit(db, ctx, { entity: 'appointment', entityId: id, action: 'validacao_farmaceutica',
                         oldStatus: dto.validacao_farmaceutica, newStatus: b.status, reason: b.motivo });
  const out = await getAppointment(db, ctx, id);
  await enqueue(db, ctx.tenantId, 'appointment.pharma_validated', webhookData(out, { motivo: b.motivo }));
  return publicView(out);
}

export async function updateAuthorization(db: Db, ctx: Ctx, id: string, b: z.infer<typeof authorizationSchema>) {
  const dto = await getAppointment(db, ctx, id, true);
  const fin = (await db.query(`SELECT * FROM financial_records WHERE appointment_id = $1 FOR UPDATE`, [id])).rows[0];
  if (!fin || !['pendente_autorizacao', 'negado', 'autorizado'].includes(fin.status))
    throw new AppError(409, 'TRANSICAO_INVALIDA', `Status financeiro atual '${fin?.status}' não admite autorização`);
  if (b.status === 'autorizado' && !b.senha) throw new AppError(422, 'SENHA_OBRIGATORIA', 'Informe a senha de autorização da operadora');
  await db.query(
    `UPDATE financial_records SET status = $2, guide_number = coalesce($3, guide_number), authorization_number = coalesce($4, authorization_number),
            authorization_valid_until = coalesce($5::date, authorization_valid_until) WHERE id = $1`,
    [fin.id, b.status, b.numero_guia ?? null, b.senha ?? null, b.validade ?? null]);
  await audit(db, ctx, { entity: 'financial_record', entityId: fin.id, action: 'autorizacao', oldStatus: fin.status, newStatus: b.status,
                         reason: b.motivo, diff: { agendamento: dto.protocolo, guia: b.numero_guia } });
  const out = await getAppointment(db, ctx, id);
  await enqueue(db, ctx.tenantId, 'appointment.authorization_updated', webhookData(out, { motivo: b.motivo }));
  return publicView(out);
}
