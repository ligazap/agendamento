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
import { diaBR, diaDaSemana, horaDe } from '@/lib/datas';
import { statusDe } from '@/lib/status';
import { TTL } from './cache';
import { MapaDoDia, ORDEM, corDaSituacao as corDe, nomeDe, type Linha } from './mapa';

/** Até quantas agendas o mapa busca horário a horário (uma chamada por profissional). */
const MAX_DETALHE = 16;
const OCUPADAS: Situacao[] = ['atendido', 'em_atendimento', 'presente', 'confirmado', 'agendado', 'faltou'];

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
            <MapaDoDia dia={dia} hoje={hoje} tz={tz} agora={agora} prestadores={prestadores} linhasDe={linhasDe} contagem={contagem}
              carregando={(p) => !!p.profissional && comProf.includes(p) && !linhasDe(p) && !detalhes[comProf.indexOf(p)]?.isError}
              podeMarcar={podeMarcar} aoMarcar={aoMarcar} />
            {prestadores.filter((p) => p.profissional).length > MAX_DETALHE
              ? <p className="text-xs text-ink-3">Horário a horário nas {MAX_DETALHE} primeiras agendas; filtre a especialidade para ver as outras em detalhe.</p> : null}
          </div>
        </div>
      )}
    </section>
  );
}
