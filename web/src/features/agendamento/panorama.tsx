import { useEffect, useMemo, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'motion/react';
import { Activity, ChevronLeft, ChevronRight, Clock3, Sparkles } from 'lucide-react';
import { buscarAgendaDoDia, type Prestador, type Situacao, type TipoAtendimento } from '@/api/agendamento';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Skeleton } from '@/components/ui/skeleton';
import { Vazio } from '@/components/ui/pagina';
import { cn } from '@/lib/cn';
import { andar, diaBR, diaDaSemana, horaDe } from '@/lib/datas';
import { TOM_COR, statusDe } from '@/lib/status';
import { TTL } from './cache';

/** Até quantas agendas o mapa busca horário a horário (uma chamada por profissional). */
const MAX_DETALHE = 16;
/** Ordem das situações nas barras e na legenda: do que já passou ao que ainda está livre. */
const ORDEM: Situacao[] = ['atendido', 'em_atendimento', 'presente', 'confirmado', 'agendado', 'faltou', 'reservado', 'bloqueado', 'livre'];
const OCUPADAS: Situacao[] = ['atendido', 'em_atendimento', 'presente', 'confirmado', 'agendado', 'faltou'];

type Linha = NonNullable<Prestador['linhas']>[number];
const nomeDe = (p: Prestador) => p.profissional?.nome ?? p.locais[0]?.sala ?? 'Agenda';
const localDe = (p: Prestador) => p.locais.map((l) => [l.sala, andar(l.andar)].filter(Boolean).join(' · ')).join(', ');
const corDe = (s: string) => TOM_COR[statusDe(s).tom];
const minutos = (iso: string, tz: string) => { const [h, m] = horaDe(iso, tz).split(':').map(Number); return h * 60 + m; };
const somarDias = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const pct = (n: number, de: number) => (de ? Math.round((n / de) * 100) : 0);

/** Relógio que anda sozinho (minuto a minuto), para a linha do "agora". */
function useAgora() {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setAgora(new Date()), 60_000); return () => clearInterval(t); }, []);
  return agora;
}

/** Anel de ocupação do dia: a fração ocupada desenhada no traço, com o número no meio. */
function AnelOcupacao({ valor, rotulo }: { valor: number; rotulo: string }) {
  const reduzir = useReducedMotion();
  const r = 52; const c = 2 * Math.PI * r;
  return (
    <figure className="relative grid size-36 shrink-0 place-items-center" aria-label={`${rotulo}: ${valor}%`}>
      <svg viewBox="0 0 120 120" className="absolute inset-0 -rotate-90" aria-hidden>
        <defs>
          <linearGradient id="anelOcupacao" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--pulse)" /><stop offset="100%" stopColor="var(--brand)" />
          </linearGradient>
        </defs>
        <circle cx="60" cy="60" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="11" />
        <motion.circle cx="60" cy="60" r={r} fill="none" stroke="url(#anelOcupacao)" strokeWidth="11" strokeLinecap="round"
          strokeDasharray={c} initial={reduzir ? false : { strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - valor / 100) }}
          transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }} />
      </svg>
      <figcaption className="text-center">
        <span className="block text-[2.1rem] font-[680] leading-none tracking-[-0.04em] text-ink tabular">{valor}<span className="text-lg text-ink-3">%</span></span>
        <span className="mt-1 block text-xs font-medium text-ink-3">{rotulo}</span>
      </figcaption>
    </figure>
  );
}

/** Barra empilhada com a situação de todas as vagas do dia. */
function BarraSituacoes({ contagem, total }: { contagem: Map<string, number>; total: number }) {
  const itens = ORDEM.filter((s) => contagem.get(s));
  return (
    <div className="grid gap-2.5">
      <div className="flex h-3 overflow-hidden rounded-full bg-surface-2" role="img"
        aria-label={itens.map((s) => `${statusDe(s).rotulo}: ${contagem.get(s)}`).join(', ')}>
        {itens.map((s) => (
          <motion.span key={s} className="h-full first:rounded-l-full last:rounded-r-full" initial={{ width: 0 }}
            animate={{ width: `${((contagem.get(s) ?? 0) / total) * 100}%` }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
            style={{ background: s === 'livre' ? 'color-mix(in oklch, var(--st-livre) 35%, var(--surface-2))' : corDe(s) }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Situação das vagas do dia">
        {itens.map((s) => (
          <li key={s} className="flex items-center gap-1.5 text-xs text-ink-2">
            <span aria-hidden className="size-2.5 rounded-full" style={{ background: corDe(s) }} />
            {statusDe(s).rotulo}<b className="tabular text-ink">{contagem.get(s)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Panorama do dia das agendas: ocupação, situação das vagas, os primeiros horários livres e o mapa por prestador ao
 * longo do dia (linha do tempo com a hora atual). Só lê GET /schedule-day: o resumo sem paciente e, para cada
 * profissional, as linhas do dia. Clicar num horário livre marca, quando a busca tem agenda para o prestador.
 */
export function PanoramaDoDia({ dia, aoMudarDia, hoje, tz, tipo, especialidade, profissional, podeMarcar, aoMarcar }: {
  dia: string; aoMudarDia: (d: string) => void; hoje: string; tz: string; tipo: TipoAtendimento; especialidade?: string; profissional?: string;
  podeMarcar: (profId: string) => boolean; aoMarcar: (profId: string, inicio: string) => void;
}) {
  const reduzir = useReducedMotion();
  const agora = useAgora();
  const resumo = useQuery({
    queryKey: ['agenda-dia', dia, tipo, especialidade ?? ''], queryFn: ({ signal }) => buscarAgendaDoDia({ dia, tipo, especialidade }, signal), staleTime: TTL.agenda,
  });
  const prestadores = useMemo(
    () => (resumo.data?.prestadores ?? []).filter((p) => p.totais.vagas > 0 && (!profissional || p.profissional?.id === profissional)),
    [resumo.data, profissional],
  );
  const comProf = prestadores.filter((p) => p.profissional).slice(0, MAX_DETALHE);
  const detalhes = useQueries({
    queries: comProf.map((p) => ({
      queryKey: ['agenda-dia', dia, tipo, 'prof', p.profissional!.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => buscarAgendaDoDia({ dia, tipo, profissional_id: p.profissional!.id }, signal),
      staleTime: TTL.agenda,
    })),
  });
  const linhasDe = (p: Prestador): Linha[] | null => {
    const i = comProf.indexOf(p);
    if (i < 0) return null;
    return detalhes[i]?.data?.prestadores.find((x) => x.profissional?.id === p.profissional?.id)?.linhas ?? null;
  };

  const tot = prestadores.reduce((a, p) => ({
    vagas: a.vagas + p.totais.vagas, livres: a.livres + p.totais.livres, ocupadas: a.ocupadas + p.totais.ocupadas,
    bloqueadas: a.bloqueadas + p.totais.bloqueadas, reservadas: a.reservadas + (p.totais.reservadas ?? 0),
  }), { vagas: 0, livres: 0, ocupadas: 0, bloqueadas: 0, reservadas: 0 });

  // Situação de cada vaga: das linhas quando há; das contagens do resumo nas agendas sem detalhe.
  const contagem = new Map<string, number>();
  const soma = (s: string, n = 1) => contagem.set(s, (contagem.get(s) ?? 0) + n);
  for (const p of prestadores) {
    const ls = linhasDe(p);
    if (ls) for (const l of ls) { if (!l.continuacao) soma(l.situacao); }
    else { soma('agendado', p.totais.ocupadas); soma('livre', p.totais.livres); soma('bloqueado', p.totais.bloqueadas); soma('reservado', p.totais.reservadas ?? 0); }
  }
  const totalSit = [...contagem.values()].reduce((a, b) => a + b, 0);
  const ocupadasDet = OCUPADAS.reduce((a, s) => a + (s === 'faltou' ? 0 : contagem.get(s) ?? 0), 0);
  const confirmadas = (['confirmado', 'presente', 'em_atendimento', 'atendido'] as const).reduce((a, s) => a + (contagem.get(s) ?? 0), 0);

  // Primeiros horários livres do dia, de todas as agendas
  const proximos = prestadores.flatMap((p) => p.proximos.map((h) => ({ ...h, p }))).sort((a, b) => a.inicio.localeCompare(b.inicio)).slice(0, 8);

  // Faixa de horas do mapa: da primeira à última vaga, em horas cheias
  const todas = prestadores.flatMap((p) => linhasDe(p) ?? []);
  const ini = todas.length ? Math.floor(Math.min(...todas.map((l) => minutos(l.inicio, tz))) / 60) * 60 : 7 * 60;
  const fim = todas.length ? Math.ceil(Math.max(...todas.map((l) => (l.fim ? minutos(l.fim, tz) : minutos(l.inicio, tz) + 30))) / 60) * 60 : 19 * 60;
  const span = Math.max(fim - ini, 60);
  const horas = Array.from({ length: span / 60 + 1 }, (_, i) => ini + i * 60);
  const agoraMin = dia === hoje ? minutos(agora.toISOString(), tz) : null;
  const agoraNoMapa = agoraMin != null && agoraMin >= ini && agoraMin <= fim;

  return (
    <section aria-labelledby="titulo-panorama" className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
      {/* Cabeçalho com o dia e a navegação */}
      <div className="relative isolate flex flex-wrap items-center gap-3 border-b border-line px-pad py-4">
        <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(120%_140%_at_0%_0%,var(--brand-soft),transparent_55%),radial-gradient(90%_120%_at_100%_0%,var(--accent-soft),transparent_60%)] opacity-80" />
        <span aria-hidden className="grid size-10 place-items-center rounded-lg bg-brand text-brand-ink shadow-sm"><Activity className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h2 id="titulo-panorama" className="text-lg font-semibold tracking-tight text-ink">Panorama das agendas</h2>
          <p className="text-sm text-ink-2"><span className="capitalize">{diaDaSemana(dia)}</span>, {diaBR(dia)}
            {dia === hoje ? <span className="ml-2 inline-flex items-center gap-1.5 rounded-full bg-surface/80 px-2 py-0.5 text-xs font-medium text-brand">
              <span aria-hidden className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-[var(--pulse)] opacity-70 motion-reduce:hidden" /><span className="relative inline-flex size-2 rounded-full bg-brand" /></span>
              agora {horaDe(agora.toISOString(), tz)}</span> : null}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="Dia anterior" onClick={() => aoMudarDia(somarDias(dia, -1))}><ChevronLeft /></Button>
          <Button variant={dia === hoje ? 'soft' : 'secondary'} size="sm" onClick={() => aoMudarDia(hoje)}>Hoje</Button>
          <Button variant="ghost" size="icon" aria-label="Próximo dia" onClick={() => aoMudarDia(somarDias(dia, 1))}><ChevronRight /></Button>
          <Input type="date" aria-label="Dia do panorama" value={dia} onChange={(e) => e.target.value && aoMudarDia(e.target.value)} className="ml-1 w-auto" />
        </div>
      </div>

      {resumo.isPending ? (
        <div className="grid gap-3 p-pad"><Skeleton className="h-36" /><Skeleton className="h-48" /></div>
      ) : resumo.isError ? (
        <p role="alert" className="p-pad text-sm text-danger">{(resumo.error as Error).message}</p>
      ) : !prestadores.length ? (
        <Vazio className="m-pad" icone={<Clock3 />} titulo={`Nenhuma agenda aberta em ${diaBR(dia)} para esse tipo`}
          texto="Troque o dia, o tipo de atendimento ou a especialidade nos filtros." />
      ) : (
        <div className="grid gap-6 p-pad">
          {/* Ocupação e situação das vagas */}
          <div className="grid items-center gap-6 md:grid-cols-[auto_1fr]">
            <AnelOcupacao valor={pct(tot.ocupadas, tot.vagas)} rotulo="ocupação" />
            <div className="grid gap-4">
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {([['Vagas', tot.vagas, 'text-ink'], ['Ocupadas', tot.ocupadas, 'text-[var(--st-atendimento)]'],
                  ['Livres', tot.livres, 'text-[var(--st-livre)]'], ['Bloqueadas', tot.bloqueadas, 'text-[var(--st-cancelado)]']] as const).map(([r, v, c]) => (
                  <div key={r} className="rounded-lg bg-surface-2/70 px-3 py-2.5">
                    <dt className="text-xs font-medium text-ink-3">{r}</dt>
                    <dd className={cn('text-2xl font-[680] leading-tight tracking-tight tabular', c)}>{v}</dd>
                  </div>
                ))}
              </dl>
              {totalSit ? <BarraSituacoes contagem={contagem} total={totalSit} /> : null}
              <p className="text-sm text-ink-2">
                <b className="tabular text-ink">{prestadores.length}</b> agenda(s)
                {ocupadasDet ? <> · <b className="tabular text-ink">{pct(confirmadas, ocupadasDet)}%</b> dos agendados já confirmaram ou chegaram</> : null}
                {contagem.get('faltou') ? <> · <b className="tabular text-[var(--st-falta)]">{contagem.get('faltou')}</b> falta(s)</> : null}
              </p>
            </div>
          </div>

          {/* Primeiros horários livres */}
          {proximos.length ? (
            <div className="grid gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-ink"><Sparkles className="size-4 text-brand" aria-hidden />Primeiros horários livres</h3>
              <ul className="flex flex-wrap gap-2">
                {proximos.map((h) => {
                  const id = h.p.profissional?.id;
                  const marca = !!id && podeMarcar(id);
                  return (
                    <li key={`${id ?? nomeDe(h.p)}-${h.inicio}`}>
                      <button type="button" disabled={!marca} onClick={() => id && aoMarcar(id, h.inicio)}
                        aria-label={`${h.hora} com ${nomeDe(h.p)}${marca ? ', agendar' : ''}`}
                        title={marca ? 'Agendar neste horário' : 'Busque um serviço deste prestador para marcar aqui'}
                        className="group flex items-center gap-2 rounded-full border border-[var(--st-livre)]/30 bg-[var(--st-livre-bg)] py-1 pl-1 pr-3 text-sm transition-[transform,box-shadow] enabled:hover:-translate-y-0.5 enabled:hover:shadow-md disabled:cursor-default">
                        <span className="rounded-full bg-surface px-2 py-0.5 font-semibold tabular text-[var(--st-livre)] shadow-sm">{h.hora}</span>
                        <span className="max-w-44 truncate text-ink-2">{nomeDe(h.p)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {/* Mapa do dia: uma linha por prestador ao longo das horas */}
          <div className="grid gap-2">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h3 className="text-sm font-semibold text-ink">Mapa do dia por prestador</h3>
              <p className="text-xs text-ink-3">Passe o mouse num horário para ver a situação{prestadores.some((p) => p.profissional && podeMarcar(p.profissional.id)) ? '; clique num horário livre para agendar' : ''}.</p>
            </div>
            <div className="overflow-x-auto rounded-lg border border-line">
              <div className="min-w-[760px]" role="table" aria-label={`Mapa das agendas em ${diaBR(dia)}`}>
                <div role="row" className="sticky top-0 z-10 grid grid-cols-[13rem_1fr] border-b border-line bg-surface-2/80 backdrop-blur">
                  <span role="columnheader" className="px-3 py-2 text-xs font-medium text-ink-3">Prestador</span>
                  <div role="columnheader" aria-label="Horas do dia" className="relative h-8">
                    {horas.map((m) => (
                      <span key={m} className="absolute top-2 -translate-x-1/2 text-[0.7rem] font-medium tabular text-ink-3 first:translate-x-0 last:-translate-x-full"
                        style={{ left: `${((m - ini) / span) * 100}%` }}>{String(m / 60).padStart(2, '0')}h</span>
                    ))}
                  </div>
                </div>
                {prestadores.map((p, ip) => {
                  const ls = linhasDe(p);
                  const carregando = !!p.profissional && comProf.includes(p) && !ls && !detalhes[comProf.indexOf(p)]?.isError;
                  const id = p.profissional?.id;
                  const marca = !!id && podeMarcar(id);
                  const ocup = pct(p.totais.ocupadas, p.totais.vagas);
                  return (
                    <div role="row" key={id ?? localDe(p)} className="grid grid-cols-[13rem_1fr] border-b border-line last:border-b-0 even:bg-surface-2/30">
                      <div role="rowheader" className="grid gap-1 px-3 py-2.5">
                        <span className="truncate text-sm font-medium text-ink" title={nomeDe(p)}>{nomeDe(p)}</span>
                        <span className="truncate text-xs text-ink-3">{[p.especialidade?.nome, p.profissional ? localDe(p) : null].filter(Boolean).join(' · ')}</span>
                        <span className="flex items-center gap-2 text-xs text-ink-3">
                          <span className="h-1 w-16 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full bg-brand" style={{ width: `${ocup}%` }} /></span>
                          <span className="tabular">{ocup}%</span>
                        </span>
                      </div>
                      <div role="cell" className="relative min-h-14">
                        {horas.map((m) => <span key={m} aria-hidden className="absolute inset-y-0 border-l border-dashed border-line/80" style={{ left: `${((m - ini) / span) * 100}%` }} />)}
                        {agoraNoMapa ? <span aria-hidden className="absolute inset-y-0 z-[1] w-0.5 bg-[var(--st-urgente)]/70" style={{ left: `${((agoraMin! - ini) / span) * 100}%` }} /> : null}
                        {carregando ? <Skeleton className="absolute inset-x-2 top-1/2 h-7 -translate-y-1/2" /> : ls ? ls.filter((l) => !l.continuacao).map((l, i) => {
                          const a = minutos(l.inicio, tz);
                          const b = l.fim ? minutos(l.fim, tz) : a + 30;
                          const cor = corDe(l.situacao);
                          const livre = l.situacao === 'livre';
                          const clicavel = livre && !l.passado && marca;
                          const txt = [`${l.hora} · ${statusDe(l.situacao).rotulo}`, l.agendamento?.paciente.nome, l.agendamento?.servico, l.motivo,
                            l.fora_da_grade || l.agendamento?.encaixe ? 'encaixe' : null].filter(Boolean).join(' · ');
                          const estilo = {
                            left: `calc(${((a - ini) / span) * 100}% + 1px)`, width: `calc(${(Math.max(b - a, 10) / span) * 100}% - 2px)`,
                            background: livre ? 'color-mix(in oklch, var(--st-livre) 10%, var(--surface))' : `color-mix(in oklch, ${cor} 22%, var(--surface))`,
                            borderColor: livre ? 'color-mix(in oklch, var(--st-livre) 45%, transparent)' : cor,
                          };
                          const classe = cn('absolute top-2 bottom-2 overflow-hidden rounded-[6px] border text-left text-[0.7rem] font-semibold leading-none tabular',
                            livre ? 'border-dashed' : 'border-l-[3px]', l.passado && 'opacity-45',
                            clicavel && 'cursor-pointer transition-transform hover:z-[2] hover:-translate-y-0.5 hover:shadow-md focus-visible:z-[2]');
                          const conteudo = <span className="block truncate px-1.5 pt-1.5" style={{ color: livre ? 'var(--st-livre)' : cor }}>{l.hora}</span>;
                          const anim = reduzir ? {} : { initial: { opacity: 0, scaleX: 0.6 }, animate: { opacity: 1, scaleX: 1 }, transition: { delay: Math.min(ip * 0.04 + i * 0.01, 0.6), duration: 0.35 } };
                          return clicavel ? (
                            <motion.button key={`${l.inicio}-${i}`} type="button" {...anim} style={{ ...estilo, transformOrigin: 'left' }} className={classe}
                              title={`${txt} · clique para agendar`} aria-label={`Agendar ${l.hora} com ${nomeDe(p)}`} onClick={() => aoMarcar(id!, l.inicio)}>{conteudo}</motion.button>
                          ) : (
                            <motion.span key={`${l.inicio}-${i}`} {...anim} style={{ ...estilo, transformOrigin: 'left' }} className={classe} title={txt}>{conteudo}</motion.span>
                          );
                        }) : (
                          <div className="absolute inset-x-2 top-1/2 flex h-7 -translate-y-1/2 overflow-hidden rounded-md" title="Sem detalhe por horário nesta agenda">
                            {([['agendado', p.totais.ocupadas], ['livre', p.totais.livres], ['bloqueado', p.totais.bloqueadas]] as const).map(([s, n]) => n ? (
                              <span key={s} style={{ flex: n, background: `color-mix(in oklch, ${corDe(s)} 25%, var(--surface))` }}
                                className="grid place-items-center text-[0.7rem] font-semibold tabular text-ink-2">{n} {statusDe(s).rotulo.toLowerCase()}</span>
                            ) : null)}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            {prestadores.filter((p) => p.profissional).length > MAX_DETALHE
              ? <p className="text-xs text-ink-3">Horário a horário nas {MAX_DETALHE} primeiras agendas; filtre a especialidade para ver as outras em detalhe.</p> : null}
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-3" aria-label="Legenda do mapa">
              {ORDEM.map((s) => (
                <li key={s} className="flex items-center gap-1.5">
                  <span aria-hidden className={cn('h-3 w-5 rounded-[4px] border', s === 'livre' ? 'border-dashed' : 'border-l-[3px]')}
                    style={{ borderColor: corDe(s), background: `color-mix(in oklch, ${corDe(s)} ${s === 'livre' ? 10 : 22}%, var(--surface))` }} />
                  {statusDe(s).rotulo}
                </li>
              ))}
              {dia === hoje ? <li className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-0.5 bg-[var(--st-urgente)]/70" />Agora</li> : null}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
