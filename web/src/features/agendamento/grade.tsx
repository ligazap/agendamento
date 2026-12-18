import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { DropdownMenu } from 'radix-ui';
import { CalendarClock, ChevronDown, OctagonX, Star } from 'lucide-react';
import { buscarAgendaDoDia, type Prestador, type Resultado, type Slot, type TipoAtendimento } from '@/api/agendamento';
import type { ItemAgenda } from '@/api/agenda';
import { useMe } from '@/app/sessao';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { DataTable } from '@/components/ui/data-table';
import { Vazio } from '@/components/ui/pagina';
import { cn } from '@/lib/cn';
import { andar, diaBR, diaDaSemana, horaDe } from '@/lib/datas';
import { TOM_COR, statusDe } from '@/lib/status';
import { acoesPara, ROTULO_ACAO } from '@/features/agenda/acoes';
import { useAcoesDaAgenda } from '@/features/agenda/usar-acoes';
import type { Agenda } from './agendas';
import { TTL } from './cache';

/** As situações da legenda, na ordem do dia de atendimento. */
export const LEGENDA = ['livre', 'agendado', 'confirmado', 'presente', 'em_atendimento', 'atendido', 'faltou'] as const;

type LinhaApi = NonNullable<Prestador['linhas']>[number];
export interface LinhaGrade extends LinhaApi { slot?: Slot; minutos: number | null }

const minutosEntre = (ini: string, fim?: string) => (fim ? Math.round((Date.parse(fim) - Date.parse(ini)) / 60_000) : null);

/**
 * Junta a grade do dia (GET /schedule-day com o prestador: livres, ocupados e bloqueados) com os horários livres que a busca
 * achou para o serviço (GET /availability). Um livre só ganha "Agendar" quando a busca o oferece: assim valem a duração e as
 * regras do serviço. Horário livre da busca que não está na grade (sala sem prestador, por exemplo) entra como livre.
 */
export function montarLinhas(linhas: LinhaApi[], slots: Slot[], duracao: number | null, tz: string): LinhaGrade[] {
  const porInicio = new Map(slots.map((s) => [Date.parse(s.inicio), s]));
  const usados = new Set<number>();
  const out: LinhaGrade[] = linhas.map((l) => {
    const t = Date.parse(l.inicio);
    const slot = l.situacao === 'livre' && !l.passado ? porInicio.get(t) : undefined;
    if (slot) usados.add(t);
    return { ...l, slot, minutos: l.agendamento ? minutosEntre(l.inicio, l.fim) : slot ? duracao : null };
  });
  for (const s of slots) {
    const t = Date.parse(s.inicio);
    if (usados.has(t)) continue;
    out.push({ hora: horaDe(s.inicio, tz), inicio: s.inicio, sala: s.local.sala, situacao: 'livre', slot: s, minutos: duracao });
  }
  return out.sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio));
}

export function contarGrade(linhas: LinhaGrade[]) {
  const c = { vagas: 0, livres: 0, ocupadas: 0, bloqueadas: 0 };
  for (const l of linhas) {
    if (l.continuacao) continue;
    c.vagas++;
    if (l.situacao === 'livre') c.livres++;
    else if (l.situacao === 'bloqueado' || l.situacao === 'reservado') c.bloqueadas++;
    else c.ocupadas++;
  }
  return c;
}

/** "Convênio · Plano" da API em duas linhas. */
const convenioPlano = (plano: string) => {
  const [conv, ...resto] = plano.split(' · ');
  return { conv: conv ?? plano, plano: resto.join(' · ') };
};

const itemDe = (l: LinhaGrade, tipo: TipoAtendimento): ItemAgenda | null => {
  const a = l.agendamento;
  if (!a?.id || !a.status) return null;
  return {
    id: a.id, protocolo: a.protocolo, status: a.status, tipo, subtipo: a.encaixe ? 'encaixe' : 'normal', start_at: l.inicio, end_at: l.fim ?? l.inicio,
    validacao_farmaceutica: 'nao_aplicavel', paciente: a.paciente.nome, prontuario: a.paciente.prontuario, procedimento: a.servico,
    sala: l.sala ?? '', status_financeiro: a.status_financeiro, convenio: a.plano,
  };
};

export function LegendaEmLinha() {
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-2" aria-label="Legenda das situações">
      {LEGENDA.map((s) => (
        <li key={s} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-full" style={{ background: TOM_COR[statusDe(s).tom] }} />{statusDe(s).rotulo}
        </li>
      ))}
    </ul>
  );
}

/**
 * Agenda única do dia (Opção 2): uma grade só, com Hora/Consultório, Situação, Paciente, Idade/Prontuário, Serviço/Duração,
 * Convênio/Plano e Ações ("Agendar" nos livres; "Ver detalhes" e o menu "Ações" nos ocupados).
 */
export function GradeDoDia({ agenda, dia, tipo, hoje, resultado, slots, carregando, tz, aoAgendar }: {
  agenda: Agenda; dia: string; tipo: TipoAtendimento; hoje: string; resultado: Resultado | null; slots: Slot[]; carregando: boolean;
  tz: string; aoAgendar: (s: Slot) => void;
}) {
  const me = useMe();
  const { acao, executar, verDetalhe, dialogos } = useAcoesDaAgenda();
  const q = useQuery({
    queryKey: ['agenda-dia', dia, tipo, 'prof', agenda.profId],
    queryFn: ({ signal }) => buscarAgendaDoDia({ dia, tipo, profissional_id: agenda.profId! }, signal),
    enabled: !!agenda.profId,
    staleTime: TTL.agenda,
  });
  const p = q.data?.prestadores.find((x) => x.profissional?.id === agenda.profId);
  const duracao = resultado?.duracao_minutos ?? null;
  const linhas = useMemo(() => montarLinhas(p?.linhas ?? [], slots, duracao, tz), [p, slots, duracao, tz]);
  const total = contarGrade(linhas);
  const local = p ? p.locais.map((l) => [l.sala, andar(l.andar)].filter(Boolean).join(' · ')).join(', ') : '';
  const esperando = carregando || (!!agenda.profId && q.isPending);

  const colunas: ColumnDef<LinhaGrade, unknown>[] = [
    {
      id: 'hora', header: 'Hora', accessorFn: (l) => l.inicio, meta: { className: 'w-24' },
      cell: ({ row: { original: l } }) => (
        <div className="tabular"><b className="flex items-center gap-1 text-ink">{l.slot?.preferido ? <Star className="size-3 fill-current text-[var(--st-aguardando)]" aria-label="preferido" /> : null}{l.hora}</b>
          {l.sala ? <span className="block text-xs text-ink-3">{l.sala}</span> : null}</div>
      ),
    },
    {
      id: 'situacao', header: 'Situação', accessorFn: (l) => statusDe(l.situacao).rotulo,
      cell: ({ row: { original: l } }) => (
        <div><StatusBadge status={l.situacao} />
          {l.continuacao ? <span className="block text-xs text-ink-3">continua</span> : null}
          {l.fora_da_grade || l.agendamento?.encaixe ? <span className="block text-xs text-ink-3">encaixe</span> : null}
          {l.motivo ? <span className="block max-w-40 truncate text-xs text-ink-3" title={l.motivo}>{l.motivo}</span> : null}</div>
      ),
    },
    {
      id: 'paciente', header: 'Paciente', accessorFn: (l) => l.agendamento?.paciente.nome ?? '',
      cell: ({ row: { original: l } }) => (l.agendamento ? (
        <div className="min-w-40"><span className="font-medium text-ink">{l.agendamento.paciente.nome}</span>
          <span className="block text-xs text-ink-3">{l.agendamento.protocolo}</span></div>
      ) : <span className="text-ink-3">—</span>),
    },
    {
      id: 'idade', header: 'Idade/Prontuário', enableSorting: false,
      cell: ({ row: { original: l } }) => (l.agendamento ? (
        <div className="tabular">{l.agendamento.paciente.idade != null ? `${l.agendamento.paciente.idade} anos` : '—'}
          <span className="block text-xs text-ink-3">{l.agendamento.paciente.prontuario ?? '—'}</span></div>
      ) : <span className="text-ink-3">—</span>),
    },
    {
      id: 'servico', header: 'Serviço/Duração', enableSorting: false,
      cell: ({ row: { original: l } }) => {
        const nome = l.agendamento?.servico ?? (l.slot ? agenda.serv : '');
        return nome ? <div className="min-w-36">{nome}{l.minutos ? <span className="block text-xs text-ink-3 tabular">{l.minutos} min</span> : null}</div>
          : <span className="text-ink-3">—</span>;
      },
    },
    {
      id: 'convenio', header: 'Convênio/Plano', enableSorting: false,
      cell: ({ row: { original: l } }) => {
        if (!l.agendamento) return <span className="text-ink-3">—</span>;
        const c = convenioPlano(l.agendamento.plano);
        return <div className="min-w-32">{c.conv}{c.plano ? <span className="block text-xs text-ink-3">{c.plano}</span> : null}</div>;
      },
    },
    {
      id: 'acoes', header: () => <span className="block text-right">Ações</span>, enableSorting: false,
      cell: ({ row: { original: l } }) => {
        if (l.slot) {
          const s = l.slot;
          return <div className="flex justify-end"><Button size="sm" variant="secondary" onClick={() => aoAgendar(s)} aria-label={`Agendar às ${l.hora}`}>Agendar</Button></div>;
        }
        const item = itemDe(l, tipo);
        if (!item) return null;
        const acoes = acoesPara(item, me.papel, dia === hoje);
        return (
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="secondary" onClick={() => verDetalhe(item.id)} aria-label={`Ver detalhes de ${item.paciente}, ${l.hora}`}>Ver detalhes</Button>
            {acoes.length ? (
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <Button size="sm" variant="secondary" aria-label={`Ações de ${item.paciente}, ${l.hora}`}
                    carregando={acao.isPending && acao.variables?.item.id === item.id}>Ações<ChevronDown aria-hidden /></Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content align="end" sideOffset={4}
                    className="z-[60] min-w-44 rounded-md border border-line bg-surface p-1 shadow-lg data-[state=open]:animate-[fade-in_120ms]">
                    {acoes.map((x) => (
                      <DropdownMenu.Item key={x} onSelect={() => executar(x, item)}
                        className={cn('cursor-pointer rounded-sm px-2.5 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-2',
                          x === 'cancelar' || x === 'falta' ? 'text-[var(--st-urgente)]' : 'text-ink')}>
                        {ROTULO_ACAO[x]}
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <section aria-labelledby="titulo-grade" className="grid gap-0 overflow-hidden rounded-lg border border-line bg-surface shadow-sm">
      <header className="grid gap-2 border-b border-line px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="titulo-grade" className="text-base font-semibold text-ink">
            {agenda.prest}<span className="font-normal text-ink-2"> · {agenda.esp !== '—' ? agenda.esp : agenda.serv}{local ? ` · ${local}` : ''}</span>
          </h2>
          {esperando ? <Skeleton className="h-4 w-56" /> : (
            <dl className="flex flex-wrap gap-x-3 text-sm" aria-label="Contadores do dia">
              {([['vagas', total.vagas, 'text-ink'], ['livres', total.livres, 'text-[var(--st-confirmado)]'], ['ocupadas', total.ocupadas, 'text-[var(--st-atendimento)]'],
                ['bloqueadas', total.bloqueadas, 'text-[var(--st-cancelado)]']] as const).map(([r, v, c]) => (
                <div key={r} className="flex items-baseline gap-1"><dd className={cn('tabular font-semibold', c)}>{v}</dd><dt className="text-ink-3">{r}</dt></div>
              ))}
            </dl>
          )}
        </div>
        <p className="text-sm text-ink-3"><span className="capitalize">{diaDaSemana(dia)}</span>, {diaBR(dia)} · {agenda.serv}{duracao ? ` · ${duracao} min` : ''} · {agenda.plano}</p>
        <LegendaEmLinha />
      </header>
      {resultado?.bloqueios.map((b) => (
        <p key={b.codigo} role="alert" className="flex gap-2 border-b border-line bg-[var(--st-urgente-bg)] px-4 py-2 text-sm text-ink">
          <OctagonX className="mt-0.5 size-4 shrink-0 text-[var(--st-urgente)]" aria-hidden /><span><b>{b.codigo}</b> · {b.mensagem}</span></p>
      ))}
      {q.isError ? <p role="alert" className="border-b border-line px-4 py-2 text-sm text-[var(--st-urgente)]">{(q.error as Error).message}</p> : null}
      {esperando ? (
        <div className="grid gap-1.5 p-3" aria-busy="true" aria-label="Carregando a agenda do dia">
          {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-row" />)}
        </div>
      ) : linhas.length ? (
        <DataTable rotulo={`Agenda de ${agenda.prest} em ${diaBR(dia)}`} colunas={colunas} dados={linhas} className="rounded-none border-0 shadow-none"
          classeLinha={(l) => cn(`linha-tom-${statusDe(l.situacao).tom}`, l.passado && 'opacity-55')} />
      ) : <div className="p-4"><Vazio icone={<CalendarClock />} titulo={`Sem horários de ${agenda.prest} em ${diaBR(dia)}`} texto="Escolha outro dia no calendário." /></div>}
      {dialogos}
    </section>
  );
}
