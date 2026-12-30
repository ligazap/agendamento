import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { fmtLocal, weekdayLocal } from '../lib/format.js';
import { encodeSlot } from '../lib/slotToken.js';
import { getPreparo, getProcedure, getProtocol, occupancyMinutes, resolveSpecialty, type Procedure, type TherapyProtocol } from './catalog.js';
import * as precos from './precos.js';
import { evaluateCoverage } from './financial.js';
import { diaLocal, evaluate, requisitosPorUnidade, usoDaCota, type Requirement } from './inventory.js';
import { findPatients } from './patients.js';
import * as cotas from './cotas.js';
import * as preferencias from './preferencias.js';
import * as reservas from './reservas.js';
import * as filtroBusca from './filtroBusca.js';
import * as retorno from './retorno.js';
import * as faltas from './politicaFaltas.js';
import * as preReq from './preRequisitos.js';
import * as janela from './janelaAgendamento.js';
import * as acessibilidade from './acessibilidade.js';
import * as intervalos from './intervaloExames.js';
import * as obito from './registroObito.js';
import * as vagasProt from './vagasProtegidas.js';
import * as limites from './limiteDiario.js';
import * as avisosAgenda from './avisosAgenda.js';
import * as distribuicao from './distribuicao.js';
import * as limiteFuturo from './limiteFuturo.js';
import * as debito from './bloqueioDebito.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD');

export const availabilityQuerySchema = z.object({
  tipo: z.enum(['consulta', 'exame', 'cirurgia', 'medicacao']),
  procedimento_id: z.string().optional(),          // UUID ou código
  procedimento_codigo: z.string().optional(),
  unidade: z.string().trim().max(40).optional(),    // id ou sigla da unidade (ADR-727)
  especialidade: z.string().optional(),             // UUID ou código (ONC_CLIN, HEMATO...)
  profissional_id: z.string().uuid().optional(),
  convenio_id: z.string().uuid().optional(),
  plano_id: z.string().uuid().optional(),
  protocolo: z.string().optional(),                 // protocolo terapêutico (infusão): UUID ou código
  paciente_id: z.string().uuid().optional(),
  telefone: z.string().optional(),
  cpf: z.string().optional(),
  data_inicio: isoDate,
  data_fim: isoDate,
  periodo: z.enum(['manha', 'tarde', 'qualquer']).optional(),
  subtipo: z.enum(['primeira_consulta', 'retorno', 'parecer']).optional(),   // ADR-628: casa com a cota de 1ª consulta/retorno
  limite: z.coerce.number().int().min(1).max(100).default(20),
  max_por_dia: z.coerce.number().int().min(1).max(50).default(6),
  preferencias: z.enum(['usar', 'ignorar']).default('usar'),   // preferências do paciente (ADR-152)
}).refine((q) => q.data_fim >= q.data_inicio, { message: 'data_fim deve ser >= data_inicio', path: ['data_fim'] })
  .refine((q) => (Date.parse(q.data_fim) - Date.parse(q.data_inicio)) / 86_400_000 <= 62,
          { message: 'intervalo máximo de 62 dias', path: ['data_fim'] });
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;

export interface SlotRow {
  template_id: string; professional_id: string | null; professional_name: string | null;
  room_id: string; room_name: string; room_floor: string | null; unidade?: { id: string; nome: string; sigla: string; endereco: string | null } | null;
  equipment_id: string | null; equipment_name: string | null;
  chair_id: string | null; chair_code: string | null; bed_id: string | null;
  start_at: Date; end_at: Date; telehealth?: boolean;
}

/** Gera os slots livres no fuso do tenant direto no Postgres (generate_series + slot_conflicts). */
export async function findSlots(db: Db, ctx: Ctx, a: {
  procedure: Procedure; protocol: TherapyProtocol | null; professionalId?: string | null;
  from: string; to: string; periodo?: string | null; patientId?: string | null;
  limit: number; perDay: number; minStart?: Date;
  /** dias (AAAA-MM-DD) a pular: estoque bloqueado no dia (lote vencido ou cota diária esgotada) */
  skipDays?: string[];
  /** id ou sigla da unidade; sem ela, as da sessão */
  unidade?: string | null;
  /** unidades sem estoque para o procedimento e os dias, por unidade, em que o estoque dela barra ('id:AAAA-MM-DD') (ADR-729) */
  semUnidades?: string[]; semUnidadeDia?: string[];
}): Promise<SlotRow[]> {
  const p = a.procedure;
  const dur = occupancyMinutes(p, a.protocol);
  const leadHours = ctx.isBot ? ctx.settings.bot_min_lead_hours : 0;
  const chairKind = p.appointment_type === 'medicacao' ? (a.protocol?.requires_bed ? 'leito' : 'poltrona') : null;
  const { rows } = await db.query(
    `WITH tpl AS (
       SELECT t.*, un.id AS un_id FROM schedule_templates t
        LEFT JOIN equipments e ON e.id = t.equipment_id
        JOIN rooms tr ON tr.id = t.room_id JOIN branches un ON un.id = tr.branch_id AND un.active
        WHERE in_branch(un.id) AND ($21::text IS NULL OR un.id::text = $21 OR un.short_code = upper($21)) AND NOT (un.id = ANY($22::uuid[])) AND t.active AND t.appointment_type = $1
          AND (($2::uuid = ANY(t.procedure_ids)) OR (t.procedure_ids IS NULL AND (t.specialty_id IS NULL OR t.specialty_id = $3)))
          AND ($4::uuid IS NULL OR t.professional_id = $4)
          AND (NOT $5 OR t.allow_bot)
          AND ($15::text IS NULL OR t.equipment_id IS NULL OR e.modality = $15)
     ),
     cand AS (
       SELECT tpl.id AS template_id, tpl.professional_id, tpl.room_id, tpl.equipment_id, tpl.telehealth,
              s AS start_at, s + make_interval(mins => $9) AS end_at
         FROM tpl
         JOIN generate_series($6::date, $7::date, interval '1 day') d(day)
           ON extract(isodow FROM d.day) = tpl.weekday
          AND d.day::date >= tpl.valid_from AND (tpl.valid_until IS NULL OR d.day::date <= tpl.valid_until)
          AND grade_semana_ok(tpl.valid_from, tpl.week_interval, d.day::date)
          AND NOT (d.day::date = ANY($20::date[])) AND NOT (tpl.un_id::text || ':' || to_char(d.day, 'YYYY-MM-DD') = ANY($23::text[]))
         CROSS JOIN LATERAL generate_series(
              (d.day::date + tpl.start_time) AT TIME ZONE $8,
              (d.day::date + tpl.end_time)   AT TIME ZONE $8 - make_interval(mins => $9),
              make_interval(mins => tpl.slot_minutes)) s
        WHERE s >= greatest(now() + make_interval(hours => $10), $16::timestamptz)
          AND ($11::text IS NULL OR $11 = 'qualquer'
               OR ($11 = 'manha' AND extract(hour FROM s AT TIME ZONE $8) < 12)
               OR ($11 = 'tarde' AND extract(hour FROM s AT TIME ZONE $8) >= 12))
     ),
     free AS (
       SELECT c.*, ch.id AS chair_id, ch.code AS chair_code,
              CASE WHEN $13::bed_kind IS NOT NULL THEN free_bed($13::bed_kind, c.end_at, $14, c.room_id) END AS bed_id
         FROM cand c
         LEFT JOIN LATERAL (
           SELECT ch.id, ch.code FROM chairs ch
            WHERE $17::text IS NOT NULL AND ch.room_id = c.room_id AND ch.active AND ch.kind = $17
              AND cardinality(slot_conflicts('medicacao', NULL, c.room_id, NULL, ch.id, c.start_at, c.end_at)) = 0
            ORDER BY ch.code LIMIT 1) ch ON true
        WHERE ($17::text IS NULL OR ch.id IS NOT NULL)
          AND cardinality(slot_conflicts($1::appointment_type, c.professional_id, c.room_id, c.equipment_id,
                                         ch.id, c.start_at, c.end_at, $12::uuid)) = 0
     ),
     ranked AS (
       SELECT f.*, row_number() OVER (PARTITION BY (f.start_at AT TIME ZONE $8)::date ORDER BY f.start_at, f.room_id) AS rn
         FROM free f WHERE $13::bed_kind IS NULL OR f.bed_id IS NOT NULL
     )
     SELECT r.template_id, r.professional_id, pr.name AS professional_name, r.room_id, rm.name AS room_name, rm.floor AS room_floor,
            CASE WHEN tem_unidades(rm.tenant_id) THEN (SELECT json_build_object('id', un.id, 'nome', un.name, 'sigla', un.short_code, 'endereco', un.address) FROM branches un WHERE un.id = rm.branch_id) END AS unidade,
            r.equipment_id, eq.name AS equipment_name, r.chair_id, r.chair_code, r.bed_id, r.start_at, r.end_at, r.telehealth
       FROM ranked r
       JOIN rooms rm ON rm.id = r.room_id
       LEFT JOIN professionals pr ON pr.id = r.professional_id
       LEFT JOIN equipments eq ON eq.id = r.equipment_id
      WHERE r.rn <= $18
      ORDER BY r.start_at, pr.name NULLS LAST
      LIMIT $19`,
    [p.appointment_type, p.id, p.specialty_id, a.professionalId ?? null, ctx.isBot, a.from, a.to, ctx.timezone,
     dur, leadHours, a.periodo ?? null, a.patientId ?? null, p.postop_bed_kind, p.postop_days, p.exam_modality,
     a.minStart ?? new Date(0), chairKind, a.perDay, a.limit, a.skipDays ?? [], a.unidade || null, a.semUnidades ?? [], a.semUnidadeDia ?? []]);
  // Reserva temporária de vaga (ADR-155): o horário reservado não é oferecido.
  // Precaução (ADR-217), látex (ADR-227) e jejum (ADR-225): as mesmas regras da marcação, numa consulta só.
  return filtroBusca.filtrar(db, ctx, { patientId: a.patientId ?? null, preparoId: p.preparo_id, procedureId: p.id }, await reservas.filtrar(db, p.appointment_type, rows));
}

export async function getAvailability(db: Db, ctx: Ctx, q: AvailabilityQuery, opts: { paciente?: any; debito?: debito.Avaliacao } = {}) {
  // ---- paciente (opcional) para checar cobertura/carteirinha/conflitos do próprio paciente
  // (o portal já sabe quem é o paciente pela sessão e o passa direto)
  let patient: any = opts.paciente ?? null;
  if (!patient && (q.paciente_id || q.cpf || q.telefone)) {
    const found = await findPatients(db, q.cpf ? { cpf: q.cpf } : q.paciente_id && !ctx.isBot ? { id: q.paciente_id } : { telefone: q.telefone });
    patient = found.length === 1 && !found[0].via_responsavel ? found[0] : null;
  }

  // ---- procedimentos candidatos
  const procRef = q.procedimento_id ?? q.procedimento_codigo;
  let protocol: TherapyProtocol | null = null;
  let procedures: Procedure[];
  if (procRef) procedures = [await getProcedure(db, procRef)];
  else if (q.protocolo) {
    protocol = await getProtocol(db, q.protocolo);
    procedures = [await getProcedure(db, protocol.procedure_id)];
  } else {
    const specialtyId = q.especialidade ? await resolveSpecialty(db, q.especialidade) : null;
    procedures = (await db.query(
      `SELECT * FROM procedures WHERE active AND appointment_type = $1 AND ($2::uuid IS NULL OR specialty_id = $2)
         AND (NOT $3 OR bot_bookable) ORDER BY name LIMIT 6`, [q.tipo, specialtyId, ctx.isBot])).rows;
    if (!procedures.length) throw new AppError(404, 'NAO_ENCONTRADO', 'Nenhum procedimento para os filtros informados');
  }

  // Política de faltas (ADR-160) e acessibilidade (ADR-162): do paciente, uma vez por busca.
  const sitFaltas = patient ? await faltas.situacao(db, patient.id) : null;
  const debitoBloq = ctx.isBot && patient ? debito.bloqueioDe(opts.debito ?? await debito.avaliar(db, ctx, patient.id)) : null;
  const falecido = patient ? await obito.ativo(db, patient.id) : null;
  const acess = patient && !ctx.isBot ? await acessibilidade.dePaciente(db, patient.id) : null;
  const resultados = [];
  for (const p of procedures) {
    if (p.appointment_type !== q.tipo)
      throw new AppError(422, 'TIPO_INCOMPATIVEL', `Procedimento ${p.code} é do tipo ${p.appointment_type}, não ${q.tipo}`);
    let proto = protocol;
    if (p.appointment_type === 'medicacao') {
      if (!proto && !q.protocolo)
        throw new AppError(422, 'PROTOCOLO_OBRIGATORIO', 'Para infusão informe o protocolo terapêutico (ex.: FOLFOX6, AC, PEMBRO)');
      proto ??= await getProtocol(db, q.protocolo!, p);
    }
    const bloqueios: { codigo: string; mensagem: string }[] = [];
    if (ctx.isBot && !p.bot_bookable)
      bloqueios.push({ codigo: 'REQUER_ATENDIMENTO_HUMANO', mensagem: `${p.name} é agendado somente pela equipe (central de agendamento).` });

    const firstDay = new Date(`${q.data_inicio}T12:00:00Z`);
    const cobertura = await evaluateCoverage(db, { tz: ctx.timezone, procedure: p, insurerId: q.convenio_id, planId: q.plano_id, patient, startAt: firstDay });
    bloqueios.push(...cobertura.bloqueios);
    // com mais de uma unidade, o estoque de cada uma decide os horários dela (ADR-729); só bloqueia a busca se faltar em todas
    const porUnidade = (await requisitosPorUnidade(db, p.id, proto?.id ?? null, q.unidade)).map((u) => ({ ...u, av: evaluate(u.reqs, ctx.settings.inventory_policy, firstDay, ctx.timezone) }));
    const comEstoque = porUnidade.filter((u) => !u.av.bloqueios.length), semEstoque = comEstoque.length ? porUnidade.filter((u) => u.av.bloqueios.length) : [];
    const estoque = (comEstoque[0] ?? porUnidade[0]).av;
    if (semEstoque.length) estoque.alertas.push(`Sem estoque em ${semEstoque.map((u) => u.nome).join(', ')}: os horários de lá não aparecem`);
    bloqueios.push(...estoque.bloqueios);
    if (ctx.isBot && sitFaltas?.bloqueado) bloqueios.push({ codigo: 'BLOQUEIO_POR_FALTAS', mensagem: faltas.mensagem(sitFaltas) });
    if (ctx.isBot && patient && debitoBloq) bloqueios.push(debitoBloq);   // bloqueio por débito (ADR-200)
    // Limite de marcações futuras (ADR-191): o canal automático já vê o bloqueio na busca.
    if (ctx.isBot && patient) { const lf = await limiteFuturo.bloqueio(db, { patientId: patient.id, tipo: p.appointment_type, specialtyId: p.specialty_id ?? null }); if (lf) bloqueios.push(lf); }
    if (falecido) bloqueios.push({ codigo: 'PACIENTE_FALECIDO', mensagem: `Há registro de óbito do paciente em ${falecido.data_obito.split('-').reverse().join('/')}.` });
    // Pré-requisitos (ADR-161), avaliados no primeiro dia da busca; no canal automático, o de bloqueio pendente barra.
    const pre = patient ? await preReq.avaliar(db, { patientId: patient.id, procedureId: p.id, start: new Date(`${q.data_inicio}T23:59:00Z`) }) : [];
    const preBloq = pre.filter((x) => !x.atendido && x.regra.modo === 'bloquear');
    if (ctx.isBot && preBloq.length)
      bloqueios.push({ codigo: 'PRE_REQUISITO_PENDENTE', mensagem: `Falta o pré-requisito: ${preBloq.map(preReq.texto).join('; ')}. Fale com a central de agendamento.` });
    // Janela de agendamento (ADR-163): só o que está dentro da antecedência mínima e máxima.
    const jan = await janela.resolver(db, ctx, p);
    const ateJanela = jan?.ate && jan.ate < q.data_fim ? jan.ate : q.data_fim;

    const hardBlock = bloqueios.some((b) => ['REQUER_ATENDIMENTO_HUMANO', 'ESTOQUE_INSUFICIENTE', 'BLOQUEIO_POR_FALTAS', 'PRE_REQUISITO_PENDENTE', 'PACIENTE_FALECIDO', 'LIMITE_MARCACOES_FUTURAS', 'DEBITO_EM_ABERTO'].includes(b.codigo))
      || ateJanela < q.data_inicio;
    // Estoque por dia: pula os dias em que um item crítico estaria vencido ou com a cota diária esgotada.
    const dias = hardBlock ? [] : await diasBloqueados(db, ctx, comEstoque, q.data_inicio, ateJanela);
    const skipDays = dias.filter((d) => d.unidades.length === comEstoque.length).map((d) => d.dia), parciais = dias.filter((d) => d.unidades.length < comEstoque.length);
    if (parciais.length) estoque.alertas.push(`Em ${parciais.length} dia(s) falta item crítico em parte das unidades: ${[...new Set(parciais.flatMap((d) => d.unidades.map((u) => u.nome)))].join(', ')}`);
    if (skipDays.length)
      estoque.alertas.push(`Sem estoque de item crítico (lote vencido ou cota diária esgotada) em ${skipDays.length} dia(s): ${skipDays.slice(0, 10).join(', ')}${skipDays.length > 10 ? '…' : ''}`);
    const brutos = hardBlock ? [] : await findSlots(db, ctx, {
      procedure: p, protocol: proto, professionalId: q.profissional_id, from: q.data_inicio, to: ateJanela,
      periodo: q.periodo, patientId: patient?.id, limit: q.limite, perDay: q.max_por_dia, unidade: q.unidade, skipDays, minStart: jan?.min_horas ? jan.desde : undefined,
      semUnidades: semEstoque.map((u) => u.unidade!), semUnidadeDia: parciais.flatMap((d) => d.unidades.map((u) => `${u.unidade}:${d.dia}`)),
    });
    // Cotas de vagas por convênio (ADR-146): some o dia em que as vagas restantes são de outra categoria.
    const cota = await cotas.filtrar(db, ctx, { procedure: p, slots: brutos, perfil: await cotas.perfil(db, cobertura, q.subtipo ?? p.default_subtype),
      livres: async (pf, dia) => cotas.capacidade(await findSlots(db, ctx, { procedure: p, protocol: null, professionalId: pf, from: dia, to: dia, limit: 500, perDay: 500 })) });
    // Preferências do paciente (ADR-152): os horários preferidos primeiro, marcados.
    const pref = patient && q.preferencias !== 'ignorar' ? await preferencias.dePaciente(db, patient.id) : null;
    // Distribuição equilibrada (ADR-189): sem profissional escolhido, primeiro quem tem menos agendamentos (preferidos na frente).
    const dist = await distribuicao.ordenar(db, { specialtyId: p.specialty_id ?? null, escolhido: q.profissional_id, preferido: pref?.profissional_id,
      slots: preferencias.ordenar(pref, cota.slots, ctx.timezone), atende: pref ? (s) => preferencias.atende(pref, s, ctx.timezone) : undefined });
    const ordenados = dist.slots;
    // Intervalo mínimo entre exames (ADR-169): o canal automático não recebe os horários dentro de um intervalo de bloqueio.
    const itv = patient ? await intervalos.janelas(db, { patientId: patient.id, procedureId: p.id }) : [];
    // Vagas protegidas (ADR-173): o canal automático não recebe o horário reservado pela equipe; a equipe o vê marcado.
    const prot = await vagasProt.regras(db, ordenados.map((s) => s.professional_id));
    const protDe = (s: any) => vagasProt.protegida(prot, s.professional_id, s.start_at, ctx.timezone);
    // Limite diário por profissional (ADR-177): o canal automático não recebe o turno cheio; a equipe vê o horário marcado.
    const lim = await limites.regras(db, ordenados.map((s) => s.professional_id));
    const usoLim = new Map<string, Awaited<ReturnType<typeof limites.uso>>>();
    for (const s of ordenados) {
      if (!s.professional_id || !lim.some((r) => r.professional_id === s.professional_id)) continue;
      const k = `${s.professional_id}:${limites.local(s.start_at, ctx.timezone).dia}`;
      if (!usoLim.has(k)) usoLim.set(k, await limites.uso(db, ctx, s.professional_id, limites.local(s.start_at, ctx.timezone).dia));
    }
    const limDe = (s: any) => {
      const u = s.professional_id && usoLim.get(`${s.professional_id}:${limites.local(s.start_at, ctx.timezone).dia}`);
      return u ? limites.cheio(lim, s.professional_id, s.start_at, ctx.timezone, u) : null;
    };
    const slots = ctx.isBot ? ordenados.filter((s) => !itv.some((j) => j.regra.modo === 'bloquear' && intervalos.dentro(j, s.start_at)) && !protDe(s) && !limDe(s)) : ordenados;
    // Regra de retorno (ADR-159): até quando o retorno sai sem cobrança.
    const rt = patient && p.appointment_type === 'consulta' && !ctx.isBot ? await retorno.avaliar(db, ctx, { patientId: patient.id,
      insurerId: cobertura.tipo_pagamento === 'convenio' ? cobertura.convenio?.id ?? null : null, specialtyId: p.specialty_id, start: new Date() }) : null;

    // Avisos da agenda (ADR-187): recados dos profissionais e salas da busca no período (o bot só os públicos).
    const avAg = await avisosAgenda.paraBusca(db, ctx, { profissionais: slots.map((s) => s.professional_id).concat(q.profissional_id ?? null),
      salas: slots.map((s) => s.room_id), de: q.data_inicio, ate: q.data_fim });
    // o preço muda com o dia, a hora ou a unidade: cada horário leva o seu (ADR-728)
    const valores = cobertura.valor_varia && slots.length ? await precos.dosHorarios(db, { procedureId: p.id, tipo: p.appointment_type, tz: ctx.timezone, tabelaId: cobertura.tabela_id!, regras: cobertura.regras_preco! }, slots.map((s) => ({ start: s.start_at, roomId: s.room_id }))) : [];
    resultados.push({
      procedimento: { id: p.id, codigo: p.code, nome: p.name, tipo: p.appointment_type },
      protocolo: proto && { id: proto.id, codigo: proto.code, nome: proto.name },
      duracao_minutos: occupancyMinutes(p, proto),
      agendavel: bloqueios.length === 0,
      bloqueios,
      cobertura: { ...cobertura, bloqueios: undefined, tabela_id: undefined, valor_varia: undefined, regras_preco: undefined },
      estoque: { status: estoque.status, alertas: estoque.alertas },
      cotas: cota.avisos.length ? cota.avisos : undefined,
      preferencias: pref ? { dias_semana: pref.dias, turno: pref.turno, profissional_id: pref.profissional_id } : undefined,
      retorno: rt?.origem ? { sem_cobranca_ate: rt.ate, consulta_de_origem: rt.origem.protocolo, prazo_dias: rt.regra.dias,
        profissional_id: rt.regra.mesmo_profissional ? rt.origem.profissional_id : null } : undefined,
      politica_faltas: sitFaltas && !ctx.isBot ? sitFaltas : undefined,
      pre_requisitos: pre.length && !ctx.isBot ? pre : undefined,
      intervalos: itv.length && !ctx.isBot ? itv.map((j) => ({ outro: j.outro, horas: j.regra.horas, modo: j.regra.modo, motivo: j.regra.motivo,
        evitar_de: j.de, evitar_ate: j.ate })) : undefined,
      janela: jan ? janela.descrever(jan) : undefined,
      avisos_agenda: avAg.length ? avAg : undefined,
      distribuicao: dist.info && !ctx.isBot ? dist.info : undefined,
      acessibilidade: acess ?? undefined,
      validacao_farmaceutica: p.requires_pharma_validation ? 'necessaria_antes_da_infusao' : 'nao_aplicavel',
      preparo: await getPreparo(db, p.preparo_id),
      sugestao: slots.length === 0 && !bloqueios.some((b) => b.codigo === 'REQUER_ATENDIMENTO_HUMANO')
        ? 'Sem vagas no período. Ofereça outro período ou a fila de espera (POST /api/v1/waitlist).' : undefined,
      slots: slots.map((s, i) => ({
        valor: valores[i],
        slot_token: encodeSlot({ tn: ctx.tenantId, pc: p.id, tp: proto?.id ?? null, s: s.start_at.toISOString(),
                                 e: s.end_at.toISOString(), pf: s.professional_id, rm: s.room_id, eq: s.equipment_id,
                                 ch: s.chair_id, bd: s.bed_id }),
        inicio: s.start_at.toISOString(),
        fim: s.end_at.toISOString(),
        inicio_local: fmtLocal(s.start_at, ctx.timezone),
        dia_semana: weekdayLocal(s.start_at, ctx.timezone),
        profissional: s.professional_id ? { id: s.professional_id, nome: s.professional_name } : null,
        local: { sala: s.room_name, andar: s.room_floor, equipamento: s.equipment_name, poltrona: s.chair_code,
                 unidade: s.unidade?.nome, unidade_id: s.unidade?.id, endereco: s.unidade?.endereco ?? undefined },
        modalidade: s.telehealth ? 'teleconsulta' : 'presencial',   // ADR-613
        leito_pos_operatorio_reservavel: p.postop_bed_kind ? !!s.bed_id : undefined,
        preferido: pref ? preferencias.atende(pref, s, ctx.timezone) : undefined,
        vaga_protegida: ctx.isBot ? undefined : protDe(s) ?? undefined,
        limite_diario: ctx.isBot ? undefined : limDe(s) ?? undefined,
      })),
    });
  }
  return { tenant: ctx.tenantName, fuso_horario: ctx.timezone, paciente_identificado: !!patient, resultados };
}

/** Dias do intervalo em que o estoque bloquearia o agendamento (lote vencido no dia ou cota diária esgotada) e em quais unidades. */
async function diasBloqueados(db: Db, ctx: Ctx, us: { unidade: string | null; nome: string | null; reqs: Requirement[] }[], de: string, ate: string) {
  if (ctx.settings.inventory_policy !== 'block') return [];
  const criticos = us.map((u) => ({ ...u, reqs: u.reqs.filter((r) => r.critical) }));
  // Sem lote com validade e sem cota, o saldo é o mesmo em todos os dias: a avaliação geral já cobre.
  const muda = (r: Requirement) => r.daily_quota != null || r.lots.some((l) => l.v != null);
  if (!criticos.some((u) => u.reqs.some(muda))) return [];
  const dias: string[] = [];
  for (let t = Date.parse(de); t <= Date.parse(ate); t += 86_400_000) dias.push(new Date(t).toISOString().slice(0, 10));
  const uso = await usoDaCota(db, [...new Set(criticos.flatMap((u) => u.reqs).filter((r) => r.daily_quota != null).map((r) => r.id))], de, ate, ctx.timezone);
  return dias.map((dia) => ({ dia, unidades: criticos.filter((u) => evaluate(u.reqs.map((r) => ({ ...r, used_on_day: uso.get(r.id)?.get(dia) ?? 0 })),
                                     'block', new Date(`${dia}T12:00:00Z`), 'UTC').bloqueios.length > 0) })).filter((d) => d.unidades.length);
}
