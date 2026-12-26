/**
 * Agenda do dia por prestador (ADR-222), calculada da grade e dos agendamentos (sem tabela nova).
 *  - Cada horário da grade (schedule_templates, no passo slot_minutes) do dia vira uma linha: livre, bloqueado
 *    (schedule_blocks do profissional, da sala ou do equipamento), reservado (slot_holds ativa) ou ocupado.
 *  - Ocupado mostra o agendamento com a situação do dia: agendado, confirmado, presente (senha do check-in aguardando
 *    ou chamada), em atendimento, atendido ou faltou. Cancelados e reagendados somem. O agendamento fora da grade
 *    (encaixe) entra como linha própria.
 *  - Sem profissional_id: só o resumo por prestador (vagas, livres, ocupadas, bloqueadas e os próximos horários livres),
 *    sem dado de paciente. Com profissional_id: também as linhas do dia, com paciente, idade, serviço e plano.
 *  - Agendas do dia (ADR-513): cada grade (schedule_templates) do prestador no dia é uma agenda, com sala, início, fim,
 *    vagas e livres; as linhas da grade trazem agenda_id. Prestador com duas agendas no dia (manhã num consultório e tarde
 *    em outro, por exemplo) aparece uma vez, com as duas na lista.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { resolveSpecialty } from './catalog.js';

export const diaSchema = z.object({
  dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tipo: z.enum(['consulta', 'exame', 'cirurgia', 'medicacao']).default('consulta'),
  profissional_id: z.string().uuid().optional(),
  especialidade: z.string().trim().min(1).optional(),   // UUID ou código, como na busca de horários
});

export type Situacao = 'livre' | 'bloqueado' | 'reservado' | 'agendado' | 'confirmado' | 'presente' | 'em_atendimento' | 'atendido' | 'faltou';

/** Situação do agendamento no dia: o check-in (senha) vale mais que o status gravado no agendamento. */
export function situacaoDoAgendamento(status: string, senha: string | null): Situacao {
  if (status === 'realizado') return 'atendido';
  if (status === 'faltou') return 'faltou';
  if (status === 'em_atendimento' || senha === 'em_atendimento') return 'em_atendimento';
  if (senha === 'aguardando' || senha === 'chamado') return 'presente';
  return status === 'confirmado' ? 'confirmado' : 'agendado';
}

const idade = (nasc: string | null, dia: string) => {
  if (!nasc) return null;
  const [y, m, d] = nasc.slice(0, 10).split('-').map(Number); const [Y, M, D] = dia.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
};
const cruza = (a0: Date, a1: Date, b0: Date | null, b1: Date | null) => (b1 == null || +a0 < +b1) && (b0 == null || +b0 < +a1);

export async function agendaDoDia(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const tz = ctx.timezone;
  const hm = (d: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  const espId = q.especialidade ? await resolveSpecialty(db, q.especialidade) : null;

  const { rows: grade } = await db.query(
    `WITH tpl AS (
       SELECT t.id, t.professional_id, t.room_id, t.equipment_id, t.slot_minutes, t.start_time, t.end_time,
              coalesce(t.specialty_id, pf.specialty_id) AS specialty_id
         FROM schedule_templates t LEFT JOIN professionals pf ON pf.id = t.professional_id
        WHERE t.active AND t.appointment_type = $1::appointment_type
          AND t.weekday = extract(isodow FROM $2::date)
          AND $2::date >= t.valid_from AND (t.valid_until IS NULL OR $2::date <= t.valid_until) AND grade_semana_ok(t.valid_from, t.week_interval, $2::date)
          AND ($3::uuid IS NULL OR t.professional_id = $3) AND ($4::uuid IS NULL OR coalesce(t.specialty_id, pf.specialty_id) = $4)
     )
     SELECT tpl.id AS template_id, tpl.professional_id, tpl.room_id, tpl.equipment_id, tpl.specialty_id, s AS start_at, s + make_interval(mins => tpl.slot_minutes) AS end_at
       FROM tpl CROSS JOIN LATERAL generate_series(($2::date + tpl.start_time) AT TIME ZONE $5,
            ($2::date + tpl.end_time) AT TIME ZONE $5 - make_interval(mins => tpl.slot_minutes), make_interval(mins => tpl.slot_minutes)) s
      ORDER BY s`, [q.tipo, q.dia, q.profissional_id ?? null, espId, tz]);

  const profs = [...new Set([...grade.map((g: any) => g.professional_id).filter(Boolean), ...(q.profissional_id ? [q.profissional_id] : [])])] as string[];
  const salasSemProf = [...new Set(grade.filter((g: any) => !g.professional_id).map((g: any) => g.room_id))] as string[];
  const salas = [...new Set(grade.map((g: any) => g.room_id))] as string[];
  const equips = [...new Set(grade.map((g: any) => g.equipment_id).filter(Boolean))] as string[];
  const vazio = { dia: q.dia, tipo: q.tipo, prestadores: [] as any[] };
  if (!profs.length && !salasSemProf.length) return vazio;

  // intervalo do dia no fuso da clínica (parâmetros do dia e do fuso)
  const lim = (dia: number, tz: number) => `tstzrange(($${dia}::date)::timestamp AT TIME ZONE $${tz}, ($${dia}::date + 1)::timestamp AT TIME ZONE $${tz})`;
  const ags = await db.query(
    `SELECT a.id, a.protocol, a.status::text AS status, a.start_at, a.end_at, a.professional_id, a.room_id, a.subtype::text AS subtipo,
            p.id AS patient_id, p.name AS paciente, p.cpf, p.birth_date::text AS nascimento, p.medical_record AS prontuario, pd.sex,
            pr.name AS servico, i.name AS convenio, pl.name AS plano, f.status::text AS status_financeiro, qt.status AS senha
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN patients_data pd ON pd.id = a.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN financial_records f ON f.appointment_id = a.id
       LEFT JOIN insurers i ON i.id = f.insurer_id LEFT JOIN insurance_plans pl ON pl.id = f.plan_id
       LEFT JOIN LATERAL (SELECT t.status FROM queue_tickets t WHERE t.appointment_id = a.id ORDER BY t.arrived_at DESC LIMIT 1) qt ON true
      WHERE a.type = $1::appointment_type AND tstzrange(a.start_at, a.end_at) && ${lim(2, 3)}
        AND a.status NOT IN ('cancelado', 'reagendado')
        AND (a.professional_id = ANY($4::uuid[]) OR (a.professional_id IS NULL AND a.room_id = ANY($5::uuid[])))
      ORDER BY a.start_at`, [q.tipo, q.dia, tz, profs, salasSemProf]);
  const bls = await db.query(
    `SELECT professional_id, room_id, equipment_id, lower(period) AS ini, upper(period) AS fim, reason
       FROM schedule_blocks WHERE period && ${lim(1, 2)}
        AND (professional_id = ANY($3::uuid[]) OR room_id = ANY($4::uuid[]) OR equipment_id = ANY($5::uuid[]))`,
    [q.dia, tz, profs, salas, equips]);
  const hds = await db.query(
    `SELECT professional_id, room_id, start_at, end_at FROM slot_holds
      WHERE status = 'ativa' AND expires_at > now() AND tstzrange(start_at, end_at) && ${lim(1, 2)}
        AND (professional_id = ANY($3::uuid[]) OR (professional_id IS NULL AND room_id = ANY($4::uuid[])))`,
    [q.dia, tz, profs, salasSemProf]);
  const pfs = await db.query(`SELECT id, name, council, specialty_id FROM professionals WHERE id = ANY($1::uuid[])`, [profs]);
  const rms = await db.query(`SELECT id, name, floor FROM rooms WHERE id = ANY($1::uuid[])`, [salas]);
  const sps = await db.query(`SELECT id, name FROM specialties`);
  const prof = new Map(pfs.rows.map((r: any) => [r.id, r]));
  const sala = new Map(rms.rows.map((r: any) => [r.id, r]));
  const esp = new Map(sps.rows.map((r: any) => [r.id, r.name]));
  const agora = new Date();

  // grupos: um por profissional (ou por sala, na grade sem profissional)
  const grupos = new Map<string, { prof: string | null; sala: string | null; especialidade: string | null; slots: any[]; salas: Set<string> }>();
  const chaveDe = (profId: string | null, salaId: string) => (profId ?? `sala:${salaId}`);
  for (const g of grade) {
    const k = chaveDe(g.professional_id, g.room_id);
    if (!grupos.has(k)) grupos.set(k, { prof: g.professional_id, sala: g.professional_id ? null : g.room_id, especialidade: g.specialty_id, slots: [], salas: new Set() });
    const gr = grupos.get(k)!; gr.slots.push(g); gr.salas.add(g.room_id);
  }
  for (const a of ags.rows) {   // dia só com encaixe (sem grade) do profissional pedido
    const k = chaveDe(a.professional_id, a.room_id);
    if (!grupos.has(k) && a.professional_id && a.professional_id === q.profissional_id)
      grupos.set(k, { prof: a.professional_id, sala: null, especialidade: (prof.get(a.professional_id) as any)?.specialty_id ?? null, slots: [], salas: new Set([a.room_id]) });
  }

  const agendamento = (a: any) => ({
    id: a.id as string, protocolo: a.protocol as string, status: a.status as string, encaixe: a.subtipo === 'encaixe',
    paciente: { id: a.patient_id as string, nome: a.paciente as string, cpf: a.cpf as string | null, prontuario: a.prontuario as string | null,
      idade: idade(a.nascimento, q.dia), sexo: (a.sex as string | null) ?? null },
    servico: a.servico as string, plano: a.convenio ? [a.convenio, a.plano].filter(Boolean).join(' · ') : 'Particular',
    status_financeiro: a.status_financeiro as string | null,
  });

  const prestadores = [...grupos.entries()].map(([chave, g]) => {
    const meus = ags.rows.filter((a: any) => (g.prof ? a.professional_id === g.prof : !a.professional_id && a.room_id === g.sala));
    const bloqueio = (s: any) => bls.rows.find((b: any) => cruza(s.start_at, s.end_at, b.ini, b.fim)
      && ((g.prof && b.professional_id === g.prof) || b.room_id === s.room_id || (s.equipment_id && b.equipment_id === s.equipment_id)));
    const reserva = (s: any) => hds.rows.some((h: any) => cruza(s.start_at, s.end_at, h.start_at, h.end_at)
      && (g.prof ? h.professional_id === g.prof : h.room_id === s.room_id));
    const usados = new Set<string>();
    const linhas: any[] = [];
    const tot = { vagas: g.slots.length, livres: 0, ocupadas: 0, bloqueadas: 0, reservadas: 0 };
    const proximos: { inicio: Date; hora: string }[] = [];
    for (const s of g.slots) {
      const base = { inicio: s.start_at as Date, fim: s.end_at as Date, hora: hm(s.start_at), sala: (sala.get(s.room_id) as any)?.name ?? null, agenda_id: s.template_id as string };
      // o encaixe nunca ocupa um horário da grade: fica como vaga a mais (fora_da_grade), sem assumir ou cobrir a vaga vigente (ADR-634)
      const noSlot = meus.filter((a: any) => a.subtipo !== 'encaixe' && cruza(s.start_at, s.end_at, a.start_at, a.end_at));
      if (noSlot.length) {
        tot.ocupadas++;
        const comecam = noSlot.filter((a: any) => +a.start_at >= +s.start_at && !usados.has(a.id));
        for (const a of comecam) { usados.add(a.id); linhas.push({ ...base, inicio: a.start_at, hora: hm(a.start_at), situacao: situacaoDoAgendamento(a.status, a.senha), agendamento: agendamento(a) }); }
        if (!comecam.length) {
          const a = noSlot[0];
          linhas.push({ ...base, situacao: situacaoDoAgendamento(a.status, a.senha), continuacao: true, agendamento: agendamento(a) });
          usados.add(a.id);
        }
        continue;
      }
      const b = bloqueio(s);
      if (b) { tot.bloqueadas++; linhas.push({ ...base, situacao: 'bloqueado', motivo: b.reason }); continue; }
      if (reserva(s)) { tot.reservadas++; linhas.push({ ...base, situacao: 'reservado' }); continue; }
      const passou = +s.start_at <= +agora;
      if (!passou) { tot.livres++; if (proximos.length < 4) proximos.push({ inicio: s.start_at, hora: base.hora }); }
      linhas.push({ ...base, situacao: 'livre', passado: passou });
    }
    for (const a of meus) if (!usados.has(a.id)) {   // fora da grade (encaixe): uma vaga a mais, já ocupada (ADR-533)
      tot.vagas++; tot.ocupadas++;
      linhas.push({ inicio: a.start_at, fim: a.end_at, hora: hm(a.start_at), sala: (sala.get(a.room_id) as any)?.name ?? null,
        situacao: situacaoDoAgendamento(a.status, a.senha), fora_da_grade: true, agendamento: agendamento(a) });
    }
    linhas.sort((x, y) => +new Date(x.inicio) - +new Date(y.inicio));
    const agendas: { id: string; sala_id: string; sala: string | null; andar: string | null; inicio: string; fim: string; vagas: number; livres: number }[] = [];
    for (const s of g.slots) {
      let a = agendas.find((x) => x.id === s.template_id);
      if (!a) { const r = sala.get(s.room_id) as any; a = { id: s.template_id, sala_id: s.room_id, sala: r?.name ?? null, andar: r?.floor ?? null, inicio: hm(s.start_at), fim: '', vagas: 0, livres: 0 }; agendas.push(a); }
      a.vagas++; a.fim = hm(s.end_at);
    }
    for (const l of linhas) if (l.agenda_id && l.situacao === 'livre' && !l.passado) { const a = agendas.find((x) => x.id === l.agenda_id); if (a) a.livres++; }
    const p = g.prof ? prof.get(g.prof) as any : null;
    return {
      chave,
      profissional: p ? { id: p.id as string, nome: p.name as string, conselho: (p.council as string | null) ?? null } : null,
      especialidade: g.especialidade ? { id: g.especialidade, nome: (esp.get(g.especialidade) as string) ?? null } : null,
      locais: [...g.salas].map((id) => { const r = sala.get(id) as any; return { sala: r?.name ?? null, andar: r?.floor ?? null }; }),
      totais: tot, proximos, agendas,
      ...(q.profissional_id ? { linhas } : {}),
    };
  });
  prestadores.sort((a, b) => (b.totais.livres > 0 ? 1 : 0) - (a.totais.livres > 0 ? 1 : 0)
    || (a.profissional?.nome ?? a.locais[0]?.sala ?? '').localeCompare(b.profissional?.nome ?? b.locais[0]?.sala ?? ''));
  return { ...vazio, prestadores };
}
