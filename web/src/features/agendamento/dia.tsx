import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { motion, useReducedMotion } from 'motion/react';
import { CalendarClock, Lock, OctagonX, Star, BedDouble, Gauge, Sunrise, Sun, Moon } from 'lucide-react';
import { buscarAgendaDoDia, type Prestador, type Resultado, type Situacao, type Slot, type TipoAtendimento } from '@/api/agendamento';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { DataTable } from '@/components/ui/data-table';
import { Vazio } from '@/components/ui/pagina';
import { Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { andar, diaBR, diaDaSemana, horaDe, sexo } from '@/lib/datas';
import { TOM_COR, statusDe } from '@/lib/status';
import type { Agenda } from './agendas';

export const SITUACOES: Situacao[] = ['livre', 'agendado', 'confirmado', 'presente', 'em_atendimento', 'atendido', 'faltou', 'reservado', 'bloqueado'];
const localDe = (p: Prestador) => p.locais.map((l) => [l.sala, andar(l.andar)].filter(Boolean).join(' · ')).join(', ');

function Totais({ t, ocupadas = false }: { t: Prestador['totais']; ocupadas?: boolean }) {
  const itens: [string, number, string][] = [
    ['Vagas', t.vagas, 'text-ink'], ['Livres', t.livres, 'text-[var(--st-confirmado)]'],
    ...(ocupadas ? [['Ocupadas', t.ocupadas, 'text-[var(--st-atendimento)]'] as [string, number, string]] : []),
    ['Bloqueadas', t.bloqueadas, 'text-[var(--st-cancelado)]'],
    ...(t.reservadas ? [['Reservadas', t.reservadas, 'text-[var(--st-aguardando)]'] as [string, number, string]] : []),
  ];
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-1">
      {itens.map(([r, v, c]) => <div key={r} className="flex items-baseline gap-1.5"><dt className="text-xs text-ink-3">{r}</dt><dd className={cn('tabular font-semibold', c)}>{v}</dd></div>)}
    </dl>
  );
}

export function Legenda() {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Legenda das situações">
      {SITUACOES.map((s) => <li key={s}><StatusBadge status={s} /></li>)}
    </ul>
  );
}

/** Horários livres do dia escolhido, para a agenda (prestador + serviço) escolhida. */
export function Horarios({ agenda, dia, resultado, slots, carregando, tz, aoAgendar }: {
  agenda: Agenda; dia: string; resultado: Resultado | null; slots: Slot[]; carregando: boolean; tz: string; aoAgendar: (s: Slot) => void;
}) {
  const reduzir = useReducedMotion();
  return (
    <section aria-labelledby="titulo-horarios" className="grid gap-3">
      <div>
        <h3 id="titulo-horarios" className="text-base font-semibold text-ink">{agenda.prest} · {agenda.serv}</h3>
        <p className="text-sm text-ink-3"><span className="capitalize">{diaDaSemana(dia)}</span>, {diaBR(dia)}
          {resultado ? <> · <span className="tabular">{slots.length}</span> horário(s) livre(s) · ocupa {resultado.duracao_minutos} min</> : null}</p>
      </div>
      {resultado?.bloqueios.map((b) => (
        <p key={b.codigo} role="alert" className="flex gap-2 rounded-md bg-[var(--st-urgente-bg)] px-3 py-2 text-sm text-ink">
          <OctagonX className="mt-0.5 size-4 shrink-0 text-[var(--st-urgente)]" aria-hidden /><span><b>{b.codigo}</b> · {b.mensagem}</span></p>
      ))}
      {carregando ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : slots.length ? (
        <div className="grid gap-4">
          {porTurno(slots, tz).map(({ turno, lista }) => (
            <section key={turno} aria-label={`${turno}: ${lista.length} horário(s)`} className="grid gap-2">
              <h4 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-3">
                {turno === 'Manhã' ? <Sunrise className="size-3.5" aria-hidden /> : turno === 'Tarde' ? <Sun className="size-3.5" aria-hidden /> : <Moon className="size-3.5" aria-hidden />}
                {turno}<span className="rounded-full bg-[var(--st-confirmado-bg)] px-1.5 text-[var(--st-confirmado)] tabular">{lista.length}</span>
                <span className="h-px flex-1 bg-line" aria-hidden />
              </h4>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2">
              {lista.map((s, i) => (
                <motion.li key={s.slot_token} initial={reduzir ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 12) * 0.02 }}>
                  <button type="button" onClick={() => aoAgendar(s)}
                    className="group flex h-full w-full flex-col items-start gap-0.5 rounded-md border border-[var(--st-confirmado)]/30 bg-[var(--st-confirmado-bg)] px-3 py-2 text-left transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-md focus-visible:-translate-y-0.5">
                    <span className="flex items-center gap-1 text-base font-semibold tabular text-[var(--st-confirmado)]">
                      {s.preferido ? <Star className="size-3.5 fill-current" aria-label="preferido" /> : null}{horaDe(s.inicio, tz)}
                    </span>
                    <span className="text-xs text-ink-2">{[s.local.sala, s.local.poltrona, s.profissional ? s.local.equipamento : null].filter(Boolean).join(' · ')}</span>
                    {s.leito_pos_operatorio_reservavel ? <span className="flex items-center gap-1 text-xs text-ink-3"><BedDouble className="size-3" aria-hidden />leito pós-op</span> : null}
                    {s.vaga_protegida ? <span className="flex items-center gap-1 text-xs text-ink-3" title={s.vaga_protegida.motivo}><Lock className="size-3" aria-hidden />vaga protegida</span> : null}
                    {s.limite_diario ? <span className="flex items-center gap-1 text-xs text-[var(--st-aguardando)]"><Gauge className="size-3" aria-hidden />limite {s.limite_diario.usados}/{s.limite_diario.maximo}</span> : null}
                  </button>
                </motion.li>
              ))}
              </ul>
            </section>
          ))}
        </div>
      ) : <p className="text-sm text-ink-3">Os horários deste dia acabaram de ser ocupados. Escolha outro dia.</p>}
    </section>
  );
}

const TURNOS = ['Manhã', 'Tarde', 'Noite'] as const;
/** Agrupa os horários livres por turno (manhã até 12h, tarde até 18h). */
function porTurno(slots: Slot[], tz: string) {
  const grupos = new Map<string, Slot[]>();
  for (const s of slots) {
    const h = Number(horaDe(s.inicio, tz).slice(0, 2));
    const t = h < 12 ? TURNOS[0] : h < 18 ? TURNOS[1] : TURNOS[2];
    grupos.set(t, [...(grupos.get(t) ?? []), s]);
  }
  return TURNOS.filter((t) => grupos.has(t)).map((turno) => ({ turno, lista: grupos.get(turno)! }));
}

/** Cards do dia: um por prestador, com vagas, livres, bloqueadas e os próximos horários (sem dados de paciente). */
export function CardsDoDia({ dia, aoMudarDia, hoje, tipo, especialidade, profissional, agendas, aoMarcar, aoVer }: {
  dia: string; aoMudarDia: (d: string) => void; hoje: string; tipo: TipoAtendimento; especialidade?: string; profissional?: string;
  agendas: Agenda[]; aoMarcar: (profId: string, inicio: string) => void; aoVer: (profId: string) => void;
}) {
  const q = useQuery({ queryKey: ['agenda-dia', dia, tipo, especialidade ?? ''], queryFn: () => buscarAgendaDoDia({ dia, tipo, especialidade }), enabled: !!dia });
  const lista = (q.data?.prestadores ?? []).filter((p) => !profissional || p.profissional?.id === profissional);
  return (
    <div className="grid gap-3">
      <label className="flex items-center gap-2 text-sm text-ink-2">Dia
        <Input type="date" value={dia} min={hoje} onChange={(e) => e.target.value && aoMudarDia(e.target.value)} className="w-auto" />
      </label>
      {q.isPending ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)}</div>
      ) : q.isError ? <p role="alert" className="text-sm text-[var(--st-urgente)]">{(q.error as Error).message}</p>
        : lista.length ? (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {lista.map((p) => {
              const id = p.profissional?.id;
              const tem = !!id && agendas.some((a) => a.profId === id);
              const ocupacao = p.totais.vagas ? 1 - p.totais.livres / p.totais.vagas : 0;
              return (
                <li key={id ?? localDe(p)} className={cn('grid gap-3 rounded-lg border border-line bg-surface p-pad shadow-sm', !p.totais.livres && 'opacity-75')}>
                  <div>
                    <p className="font-semibold text-ink">{p.profissional?.nome ?? localDe(p)}</p>
                    <p className="text-xs text-ink-3">{[p.profissional?.conselho, p.especialidade?.nome, p.profissional ? localDe(p) : null].filter(Boolean).join(' · ')}</p>
                  </div>
                  <Totais t={p.totais} />
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${Math.round(ocupacao * 100)}% ocupado`}>
                    <div className="h-full rounded-full" style={{ width: `${ocupacao * 100}%`, background: TOM_COR.atendimento }} />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {p.proximos.length ? p.proximos.map((h) => (
                      <button key={h.inicio} type="button" disabled={!tem} onClick={() => id && aoMarcar(id, h.inicio)}
                        title={tem ? 'Agendar neste horário' : 'Sem vaga para o serviço buscado'}
                        className="min-h-9 rounded-md border border-[var(--st-confirmado)]/30 bg-[var(--st-confirmado-bg)] px-2.5 text-sm font-semibold tabular text-[var(--st-confirmado)] hover:shadow-sm disabled:border-line disabled:bg-surface-2 disabled:text-ink-3">
                        {h.hora}
                      </button>
                    )) : <span className="text-sm text-ink-3">Sem horário livre.</span>}
                  </div>
                  {tem ? <Button variant="link" size="sm" className="justify-self-start px-0" onClick={() => aoVer(id!)}><CalendarClock aria-hidden />Ver a agenda do dia</Button> : null}
                </li>
              );
            })}
          </ul>
        ) : <Vazio icone={<CalendarClock />} titulo={`Nenhuma agenda em ${diaBR(dia)} para esses filtros`} />}
    </div>
  );
}

type Linha = NonNullable<Prestador['linhas']>[number] & { pacienteTxt: string; situacaoTxt: string };

/** Agenda completa do dia do prestador: cada horário da grade com a situação em cores, e Agendar nos livres. */
export function AgendaCompletaDoDia({ dia, tipo, profId, slots, tz, aoAgendar }: {
  dia: string; tipo: TipoAtendimento; profId: string; slots: Slot[]; tz: string; aoAgendar: (s: Slot) => void;
}) {
  const q = useQuery({ queryKey: ['agenda-dia', dia, tipo, 'prof', profId], queryFn: () => buscarAgendaDoDia({ dia, tipo, profissional_id: profId }) });
  const p = q.data?.prestadores.find((x) => x.profissional?.id === profId);
  const livre = (inicio: string) => slots.find((s) => Date.parse(s.inicio) === Date.parse(inicio));
  const linhas: Linha[] = (p?.linhas ?? []).map((l) => ({ ...l, pacienteTxt: l.agendamento?.paciente.nome ?? '', situacaoTxt: statusDe(l.situacao).rotulo }));
  const colunas: ColumnDef<Linha, unknown>[] = [
    { accessorKey: 'hora', header: 'Hora', cell: (c) => <><b className="tabular">{c.row.original.hora}</b>{c.row.original.sala ? <span className="block text-xs text-ink-3">{c.row.original.sala}</span> : null}</> },
    {
      accessorKey: 'situacaoTxt', header: 'Situação', meta: { filtro: true }, cell: (c) => {
        const l = c.row.original;
        return <><StatusBadge status={l.situacao} />{l.continuacao ? <span className="ml-1 text-xs text-ink-3">(continua)</span> : null}
          {l.fora_da_grade || l.agendamento?.encaixe ? <span className="ml-1 text-xs text-ink-3">(encaixe)</span> : null}
          {l.motivo ? <span className="mt-1 block text-xs text-ink-3">{l.motivo}</span> : null}</>;
      },
    },
    { accessorKey: 'pacienteTxt', header: 'Paciente', cell: (c) => c.row.original.agendamento ? <>{c.row.original.agendamento.paciente.nome}<span className="block text-xs text-ink-3">{c.row.original.agendamento.protocolo}</span></> : null },
    { id: 'idade', header: 'Idade', cell: (c) => c.row.original.agendamento?.paciente.idade ?? '', meta: { alinhar: 'direita' } },
    { id: 'sexo', header: 'Sexo', cell: (c) => (c.row.original.agendamento ? sexo(c.row.original.agendamento.paciente.sexo) || '—' : '') },
    { id: 'prontuario', header: 'Prontuário', cell: (c) => (c.row.original.agendamento ? c.row.original.agendamento.paciente.prontuario ?? '—' : '') },
    { id: 'servico', header: 'Serviço', cell: (c) => c.row.original.agendamento?.servico ?? '' },
    { id: 'plano', header: 'Plano', cell: (c) => c.row.original.agendamento?.plano ?? '' },
    {
      id: 'acao', header: '', enableSorting: false, cell: (c) => {
        const l = c.row.original;
        const s = l.situacao === 'livre' && !l.passado ? livre(l.inicio) : undefined;
        return s ? <Button size="sm" variant="soft" onClick={() => aoAgendar(s)} aria-label={`Agendar às ${horaDe(s.inicio, tz)}`}>Agendar</Button> : null;
      },
    },
  ];
  if (q.isPending) return <div className="grid gap-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-row" />)}</div>;
  if (q.isError) return <p role="alert" className="text-sm text-[var(--st-urgente)]">{(q.error as Error).message}</p>;
  if (!p) return <p className="text-sm text-ink-3">Sem agenda neste dia.</p>;
  return (
    <div className="grid gap-3">
      <Totais t={p.totais} ocupadas />
      <Legenda />
      <DataTable rotulo={`Agenda completa de ${p.profissional?.nome ?? ''} em ${diaBR(dia)}`} colunas={colunas} dados={linhas}
        vazio="Sem horários neste dia." classeLinha={(l) => cn(`linha-tom-${statusDe(l.situacao).tom}`, l.passado && 'opacity-55')} />
    </div>
  );
}
