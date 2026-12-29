/**
 * Simulador de agenda (ADR-705): o efeito de abrir um turno, dar férias a um médico ou mudar a duração da consulta, antes de mexer.
 *  - Simular só lê. Conta as vagas da grade dia a dia, com os bloqueios e os horários marcados, no cenário de hoje e no proposto,
 *    e lista os pacientes que ficariam sem horário (férias) ou fora do novo encaixe (duração).
 *  - Aplicar repete a conta e confere com a que a pessoa viu: se a agenda mudou no meio, para e pede nova simulação. A mudança passa
 *    pelos mesmos serviços da grade e dos bloqueios, com as mesmas permissões. Ninguém é desmarcado: remarcar é decisão da equipe.
 *  - A vaga é o intervalo da grade. Um procedimento mais longo que o intervalo ocupa mais de uma.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { DIAS, criar as criarGrade, editar as editarGrade, gradeSchema, previa } from './agendaGrade.js';
import { audit } from './audit.js';
import { criarBloqueio } from './bloqueios.js';
import { hojeEm } from './dia.js';

const uuid = z.string().uuid(), dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const semanas = z.number().int().min(1).max(12).default(4);
export const simularSchema = z.discriminatedUnion('cenario', [
  z.object({ cenario: z.literal('turno'), semanas, grade: gradeSchema }).strict(),
  z.object({ cenario: z.literal('ferias'), profissional_id: uuid, de: dia, ate: dia, motivo: z.string().trim().min(3).max(200).default('Férias') }).strict(),
  z.object({ cenario: z.literal('duracao'), semanas, profissional_id: uuid, bloco_id: uuid.optional(), intervalo_minutos: z.number().int().min(5).max(240) }).strict(),
]);
export const aplicarSchema = z.object({ pedido: simularSchema, conferencia: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
type Pedido = z.infer<typeof simularSchema>;

const mais = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay() || 7;
const min = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5)), hh = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Um bloco da grade, já com o que interessa à conta. */
type Bloco = { id: string; prof: string | null; equip: string | null; sala: string; dia: number; ini: string; fim: string; passo: number; de: string; ate: string | null; semanas: number; nome: string };
type Fora = { prof: string | null; equip: string | null; sala: string | null; de: string; ate: string };   // em 'AAAA-MM-DD HH:MM', hora do hospital
type Marcado = { id: string; protocolo: string; paciente: string; servico: string; prof: string | null; equip: string | null; de: string; ate: string; inicio: Date };

const LOCAL = (c: string) => `to_char(${c} AT TIME ZONE $3, 'YYYY-MM-DD HH24:MI')`;
/** Tudo que a conta usa, em três consultas, para um ou mais recursos (profissionais ou equipamentos). */
async function dados(db: Db, tz: string, de: string, ate: string, recursos: string[]) {
  const { rows: bl } = await db.query(`SELECT id, professional_id AS prof, equipment_id AS equip, room_id AS sala, weekday AS dia, to_char(start_time, 'HH24:MI') AS ini, to_char(end_time, 'HH24:MI') AS fim, slot_minutes AS passo,
      to_char(valid_from, 'YYYY-MM-DD') AS de, to_char(valid_until, 'YYYY-MM-DD') AS ate, week_interval AS semanas, name AS nome FROM schedule_templates
     WHERE active AND appointment_type IN ('consulta', 'exame') AND (professional_id = ANY($1::uuid[]) OR (professional_id IS NULL AND equipment_id = ANY($1::uuid[]))) AND valid_from <= $3::date AND coalesce(valid_until, 'infinity') >= $2::date
     ORDER BY weekday, start_time`, [recursos, de, ate]);
  const janela = [de, ate, tz];
  const { rows: fo } = await db.query(`SELECT professional_id AS prof, equipment_id AS equip, room_id AS sala, ${LOCAL('greatest(lower(period), $1::date::timestamp AT TIME ZONE $3)')} AS de, ${LOCAL('least(upper(period), ($2::date + 1)::timestamp AT TIME ZONE $3)')} AS ate
      FROM schedule_blocks WHERE period && tstzrange($1::date::timestamp AT TIME ZONE $3, ($2::date + 1)::timestamp AT TIME ZONE $3)`, janela);
  const { rows: ma } = await db.query(`SELECT a.id, a.protocol AS protocolo, p.name AS paciente, pr.name AS servico, a.professional_id AS prof, a.equipment_id AS equip, a.start_at AS inicio, ${LOCAL('a.start_at')} AS de, ${LOCAL('a.end_at')} AS ate
      FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
     WHERE a.status IN ('agendado', 'confirmado', 'em_atendimento') AND a.start_at < ($2::date + 1)::timestamp AT TIME ZONE $3 AND a.end_at > $1::date::timestamp AT TIME ZONE $3
       AND (a.professional_id = ANY($4::uuid[]) OR a.equipment_id = ANY($4::uuid[])) ORDER BY a.start_at`, [...janela, recursos]);
  return { blocos: bl as Bloco[], fora: fo as Fora[], marcados: ma as Marcado[] };
}

type Dia = { dia: string; vagas: number; livres: number };
const cruza = (a: { de: string; ate: string }, b: { de: string; ate: string }) => a.de < b.ate && a.ate > b.de;
/** As vagas de cada dia: o intervalo da grade fora dos bloqueios e do passado; livre é a que nenhum horário marcado toca. */
function contar(blocos: Bloco[], fora: Fora[], marcados: Marcado[], de: string, ate: string, agora: string): Dia[] {
  const out: Dia[] = [];
  for (let d = de; d <= ate; d = mais(d, 1)) {
    let vagas = 0, livres = 0;
    for (const b of blocos) {
      if (b.dia !== dow(d) || d < b.de || (b.ate && d > b.ate) || (b.semanas > 1 && Math.floor((Date.parse(d) - Date.parse(b.de)) / 6048e5) % b.semanas !== 0)) continue;
      for (let m = min(b.ini); m + b.passo <= min(b.fim); m += b.passo) {
        const s = { de: `${d} ${hh(m)}`, ate: `${d} ${hh(m + b.passo)}` };
        if (s.de < agora || fora.some((f) => ((f.prof && f.prof === b.prof) || (f.equip && f.equip === b.equip) || (f.sala && f.sala === b.sala)) && cruza(s, f))) continue;
        vagas++;
        if (!marcados.some((a) => (b.prof ? a.prof === b.prof : a.equip === b.equip) && cruza(s, a))) livres++;
      }
    }
    out.push({ dia: d, vagas, livres });
  }
  return out;
}
const soma = (l: Dia[]) => ({ vagas: l.reduce((s, x) => s + x.vagas, 0), livres: l.reduce((s, x) => s + x.livres, 0) });
const paciente = (a: Marcado) => ({ id: a.id, protocolo: a.protocolo, paciente: a.paciente, servico: a.servico, inicio: a.inicio });

async function medico(db: Db, id: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, specialty_id FROM professionals WHERE id = $1 AND active`, [id]);
  if (!p) throw notFound('Profissional');
  return p as { id: string; name: string; specialty_id: string | null };
}

export async function simular(db: Db, ctx: Ctx, b: Pedido) {
  const tz = ctx.timezone, agora = new Date().toLocaleString('sv-SE', { timeZone: tz }).slice(0, 16), hoje = hojeEm(tz);
  let de = hoje, ate = hoje, recurso: string, nome: string, titulo: string, impedimentos: string[] = [], avisos: string[] = [];
  let base: unknown, antes: Dia[], depois: Dia[], afetados: Marcado[] = [], colegas: { id: string; nome: string; livres: number }[] | null = null, fila: number | null = null, mudanca: Record<string, unknown> = {};

  if (b.cenario === 'turno') {
    const g = b.grade, p = await previa(db, ctx, g);
    de = p.vigencia.de; ate = g.dia_extra ?? mais(de, b.semanas * 7 - 1); if (p.vigencia.ate && p.vigencia.ate < ate) ate = p.vigencia.ate;
    recurso = (g.profissional_id ?? g.equipamento_id)!; nome = p.profissional.nome;
    titulo = g.dia_extra ? `Dia extra de ${nome}` : `Novo turno de ${nome}`;
    impedimentos = p.conflitos.map((c) => c.mensagem);
    const d = await dados(db, tz, de, ate, [recurso]);
    base = d;
    const novos: Bloco[] = p.dias.flatMap((x) => p.turnos.map((t) => ({ id: 'novo', prof: g.profissional_id ?? null, equip: g.equipamento_id ?? null, sala: g.sala_id, dia: x.dia, ini: t.inicio, fim: t.fim, passo: g.intervalo_minutos, de, ate: p.vigencia.ate, semanas: g.a_cada_semanas, nome: 'novo' })));
    antes = contar(d.blocos, d.fora, d.marcados, de, ate, agora); depois = contar([...d.blocos, ...novos], d.fora, d.marcados, de, ate, agora);
    if (soma(depois).vagas === soma(antes).vagas) avisos.push('Nenhuma vaga nova no período: os dias escolhidos já passaram ou estão bloqueados.');
    // a mesma regra do aviso de novos horários (avisarFila)
    const { rows: [w] } = await db.query(`SELECT count(*)::int AS n FROM waitlist w WHERE w.status = 'aguardando' AND ($1::uuid IS NULL OR w.professional_id IS NULL OR w.professional_id = $1)
        AND (w.procedure_id = ANY($2::uuid[]) OR (w.procedure_id IS NULL AND w.specialty_id = (SELECT specialty_id FROM professionals WHERE id = $1)))`, [g.profissional_id ?? null, g.procedimento_ids ?? []]);
    fila = w.n; mudanca = { dias: p.dias.map((x) => x.nome), por_semana: p.por_semana, sala: p.sala.nome };
  } else if (b.cenario === 'ferias') {
    if (b.de > b.ate) throw new AppError(400, 'VALIDACAO', 'O início vem antes do fim');
    if (b.de < hoje) throw new AppError(422, 'PERIODO_PASSADO', 'O período começa hoje ou depois');
    if (mais(b.de, 92) < b.ate) throw new AppError(422, 'PERIODO_LONGO', 'Simule até 3 meses por vez');
    const p = await medico(db, b.profissional_id); de = b.de; ate = b.ate; recurso = p.id; nome = p.name; titulo = `${b.motivo} de ${nome}`;
    const { rows: col } = p.specialty_id ? await db.query(`SELECT id, name AS nome FROM professionals WHERE active AND specialty_id = $1 AND id <> $2 ORDER BY name LIMIT 30`, [p.specialty_id, p.id]) : { rows: [] as any[] };
    const d = await dados(db, tz, de, ate, [p.id, ...col.map((x: any) => x.id)]), seus = d.blocos.filter((x) => x.prof === p.id); base = d;
    antes = contar(seus, d.fora, d.marcados, de, ate, agora); depois = contar(seus, [...d.fora, { prof: p.id, equip: null, sala: null, de: `${de} 00:00`, ate: `${mais(ate, 1)} 00:00` }], d.marcados, de, ate, agora);
    afetados = d.marcados.filter((a) => a.prof === p.id && a.ate > agora);
    colegas = col.map((c: any) => ({ id: c.id as string, nome: c.nome as string, livres: soma(contar(d.blocos.filter((x) => x.prof === c.id), d.fora, d.marcados, de, ate, agora)).livres })).filter((c: any) => c.livres > 0).sort((x: any, y: any) => y.livres - x.livres);
    if (!seus.length) avisos.push('Este profissional não tem grade no período.');
  } else {
    const p = await medico(db, b.profissional_id); ate = mais(hoje, b.semanas * 7 - 1); recurso = p.id; nome = p.name; titulo = `Consultas de ${b.intervalo_minutos} minutos com ${nome}`;
    const d = await dados(db, tz, de, ate, [p.id]), alvo = d.blocos.filter((x) => x.prof === p.id && (!b.bloco_id || x.id === b.bloco_id));
    base = d;
    if (!alvo.length) throw new AppError(422, 'SEM_GRADE', 'Este profissional não tem grade nesse período');
    const mudam = alvo.filter((x) => x.passo !== b.intervalo_minutos);
    if (!mudam.length) throw new AppError(422, 'SEM_MUDANCA', `A grade já é de ${b.intervalo_minutos} minutos`);
    impedimentos = mudam.filter((x) => min(x.fim) - min(x.ini) < b.intervalo_minutos).map((x) => `O turno de ${DIAS[x.dia].toLowerCase()} das ${x.ini} às ${x.fim} é menor que ${b.intervalo_minutos} minutos`);
    const novos = d.blocos.map((x) => (mudam.includes(x) ? { ...x, passo: b.intervalo_minutos } : x));
    antes = contar(d.blocos, d.fora, d.marcados, de, ate, agora); depois = contar(novos, d.fora, d.marcados, de, ate, agora);
    // marcados que deixam de começar junto com uma vaga: continuam valendo, mas quebram o encaixe e podem tomar duas
    afetados = d.marcados.filter((a) => a.prof === p.id && a.de >= agora && mudam.some((x) => { const [dd, h] = a.de.split(' ');
      return x.dia === dow(dd) && dd >= x.de && (!x.ate || dd <= x.ate) && h >= x.ini && h < x.fim && (min(h) - min(x.ini)) % b.intervalo_minutos !== 0; }));
    mudanca = { blocos: mudam.map((x) => ({ id: x.id, dia: DIAS[x.dia], inicio: x.ini, fim: x.fim, de: x.passo, para: b.intervalo_minutos })) };
  }

  const porSemana = [] as { de: string; ate: string; antes: number; depois: number; livres_antes: number; livres_depois: number }[];
  for (let i = 0; i < antes.length; i += 7) { const x = soma(antes.slice(i, i + 7)), y = soma(depois.slice(i, i + 7)), f = Math.min(i + 6, antes.length - 1);
    porSemana.push({ de: antes[i].dia, ate: antes[f].dia, antes: x.vagas, depois: y.vagas, livres_antes: x.livres, livres_depois: y.livres }); }
  const a = soma(antes), z1 = soma(depois), itens = afetados.map(paciente);
  // a grade, os bloqueios e os marcados que a pessoa viu: se mudarem até a hora de aplicar, a simulação vence (o relógio andar não conta)
  const conferencia = createHash('sha256').update(JSON.stringify({ b, base, impedimentos })).digest('hex');
  return { cenario: b.cenario, titulo, recurso: { id: recurso, nome }, periodo: { de, ate }, antes: a, depois: z1, diferenca: { vagas: z1.vagas - a.vagas, livres: z1.livres - a.livres }, semanas: porSemana, afetados: itens, colegas, fila_espera: fila, mudanca,
    impedimentos, avisos, pode_aplicar: !impedimentos.length, conferencia };
}

export async function aplicar(db: Db, ctx: Ctx, b: z.infer<typeof aplicarSchema>) {
  const p = b.pedido;
  // dois pedidos ao mesmo tempo para o mesmo recurso: o segundo refaz a conta depois do primeiro
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('simulador:' || $1::text))`, [p.cenario === 'turno' ? p.grade.profissional_id ?? p.grade.equipamento_id : p.profissional_id]);
  const s = await simular(db, ctx, p);
  if (s.conferencia !== b.conferencia) throw new AppError(409, 'SIMULACAO_VENCIDA', 'A agenda mudou depois da simulação: simule de novo antes de aplicar');
  if (!s.pode_aplicar) throw new AppError(422, 'SIMULACAO_IMPEDIDA', s.impedimentos[0]);
  let avisados = 0;
  if (p.cenario === 'turno') avisados = (await criarGrade(db, ctx, p.grade)).avisados;
  else if (p.cenario === 'ferias') await criarBloqueio(db, ctx, { escopo: 'profissional', recurso_id: p.profissional_id, data_inicio: p.de, data_fim: p.ate, motivo: p.motivo });
  else for (const x of s.mudanca.blocos as { id: string }[]) await editarGrade(db, ctx, x.id, { intervalo_minutos: p.intervalo_minutos });
  await audit(db, ctx, { entity: 'schedule_simulation', entityId: s.recurso.id, action: 'simulacao_aplicada', diff: { cenario: p.cenario, periodo: s.periodo, vagas: s.diferenca.vagas, livres: s.diferenca.livres, afetados: s.afetados.length } });
  return { aplicado: true, titulo: s.titulo, diferenca: s.diferenca, afetados: s.afetados, avisados };
}
