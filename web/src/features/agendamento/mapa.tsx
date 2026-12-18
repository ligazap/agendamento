import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { Tooltip } from 'radix-ui';
import { ChevronLeft, ChevronRight, Eye, EyeOff, X } from 'lucide-react';
import type { Prestador, Situacao } from '@/api/agendamento';
import { Dica } from '@/components/ui/dica';
import { Skeleton } from '@/components/ui/skeleton';
import { useAcoesDaAgenda } from '@/features/agenda/usar-acoes';
import { cn } from '@/lib/cn';
import { andar, diaBR, horaDe } from '@/lib/datas';
import { TOM_COR, statusDe } from '@/lib/status';

export type Linha = NonNullable<Prestador['linhas']>[number];

/** Ordem das situações nas barras e na legenda: do que já passou ao que ainda está livre. */
export const ORDEM: Situacao[] = ['atendido', 'em_atendimento', 'presente', 'confirmado', 'agendado', 'faltou', 'reservado', 'bloqueado', 'livre'];

/**
 * Cor de cada situação no mapa: uma por situação (os tons gerais juntam agendado, presente e reservado na mesma cor).
 * Só tokens do tema, para valer no claro e no escuro.
 */
export const COR_SITUACAO: Record<Situacao, string> = {
  agendado: 'var(--st-atendimento)',
  confirmado: 'var(--st-confirmado)',
  presente: 'var(--st-aguardando)',
  em_atendimento: 'var(--accent)',
  atendido: 'var(--brand)',
  reservado: 'color-mix(in oklch, var(--st-aguardando) 50%, var(--st-urgente))',
  bloqueado: 'var(--st-cancelado)',
  faltou: 'var(--st-falta)',
  livre: 'var(--st-livre)',
};
export const corDaSituacao = (s: string) => COR_SITUACAO[s as Situacao] ?? TOM_COR[statusDe(s).tom];

export const nomeDe = (p: Prestador) => p.profissional?.nome ?? p.locais[0]?.sala ?? 'Agenda';
export const localDe = (p: Prestador) => p.locais.map((l) => [l.sala, andar(l.andar)].filter(Boolean).join(' · ')).join(', ');
export const minutos = (iso: string, tz: string) => { const [h, m] = horaDe(iso, tz).split(':').map(Number); return h * 60 + m; };
const pct = (n: number, de: number) => (de ? Math.round((n / de) * 100) : 0);
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** A cor vermelha da linha do "agora", fixa como no pedido. */
const VERMELHO_AGORA = '#dc2626';
/** Menor largura de um horário, em px: cabe "HH:MM" inteiro com a barra lateral e o respiro. */
const MIN_SLOT = 54;
/** Altura de cada faixa da linha (horários que se sobrepõem, como encaixes, vão para a faixa de baixo). */
const FAIXA = 40;

type Zoom = 30 | 60;

interface Bloco { l: Linha; a: number; b: number; faixa: number }

/** Põe cada horário numa faixa: o que começa antes de o anterior terminar desce uma faixa, em vez de cobrir o outro. */
function emFaixas(ls: Linha[], tz: string): { blocos: Bloco[]; faixas: number } {
  const fins: number[] = [];
  const blocos = ls.filter((l) => !l.continuacao)
    .map((l) => { const a = minutos(l.inicio, tz); return { l, a, b: l.fim ? Math.max(minutos(l.fim, tz), a + 5) : a + 30, faixa: 0 }; })
    .sort((x, y) => x.a - y.a);
  for (const bl of blocos) {
    let f = fins.findIndex((fim) => fim <= bl.a);
    if (f < 0) { f = fins.length; fins.push(bl.b); } else fins[f] = bl.b;
    bl.faixa = f;
  }
  return { blocos, faixas: Math.max(fins.length, 1) };
}

/** Pixels por minuto: o horário mais curto do dia sempre cabe "HH:MM"; o zoom de 30 min abre mais a grade. */
export function escalaDoMapa(duracaoMinima: number, zoom: Zoom) {
  const paraOTexto = MIN_SLOT / Math.max(duracaoMinima, 5);
  return zoom === 30 ? Math.max(paraOTexto * 1.5, 2.6) : Math.max(paraOTexto, 1.4);
}

/** Card flutuante de um horário: situação, hora, paciente, convênio e procedimento. */
function CartaoDoHorario({ bloco, prestador, rodape, children }: { bloco: Bloco; prestador: string; rodape?: string; children: ReactElement }) {
  const { l, a, b } = bloco;
  const st = statusDe(l.situacao);
  const Icone = st.icone;
  const cor = corDaSituacao(l.situacao);
  const ag = l.agendamento;
  return (
    <Tooltip.Root delayDuration={120}>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side="top" sideOffset={8} collisionPadding={12}
          className="z-[80] w-72 rounded-lg border border-line bg-surface p-3 text-sm text-ink shadow-xl data-[state=delayed-open]:animate-[fade-in_120ms]">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold"
              style={{ color: `color-mix(in oklch, ${cor} 78%, var(--ink))`, background: `color-mix(in oklch, ${cor} 14%, var(--surface))` }}>
              <Icone className="size-3.5" aria-hidden />{st.rotulo}
            </span>
            <span className="font-semibold tabular text-ink">{hhmm(a)}–{hhmm(b)}</span>
          </div>
          {ag ? (
            <dl className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-ink-3">Paciente</dt><dd className="font-semibold text-ink">{ag.paciente.nome}</dd>
              <dt className="text-ink-3">Convênio</dt><dd className="text-ink-2">{ag.plano || 'Não informado'}</dd>
              <dt className="text-ink-3">Procedimento</dt><dd className="text-ink-2">{ag.servico}</dd>
            </dl>
          ) : l.motivo ? <p className="mt-2 text-xs text-ink-2">{l.motivo}</p> : null}
          <p className="mt-2 text-xs text-ink-3">
            {[prestador, l.sala, ag?.encaixe || l.fora_da_grade ? 'Encaixe' : null, l.passado ? 'Já passou' : null].filter(Boolean).join(' · ')}
          </p>
          {rodape ? <p className="mt-2 border-t border-line pt-2 text-xs font-medium text-brand">{rodape}</p> : null}
          <Tooltip.Arrow className="fill-[var(--surface)] [filter:drop-shadow(0_1px_0_var(--line))]" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/**
 * Mapa do dia por prestador: a coluna do prestador fica parada e a grade das horas rola na horizontal. Cada horário
 * tem largura proporcional à duração, nunca menor que o "HH:MM". Livres só aparecem ao passar o mouse na linha ou no
 * modo "Mostrar livres"; a legenda conta cada situação e destaca as escolhidas; a linha vermelha marca a hora atual.
 * Clicar num livre marca (quando a busca tem agenda para o prestador); clicar num ocupado abre o agendamento.
 */
export function MapaDoDia({ dia, hoje, tz, agora, prestadores, linhasDe, carregando, contagem, podeMarcar, aoMarcar }: {
  dia: string; hoje: string; tz: string; agora: Date; prestadores: Prestador[];
  linhasDe: (p: Prestador) => Linha[] | null; carregando: (p: Prestador) => boolean; contagem: Map<string, number>;
  podeMarcar: (profId: string) => boolean; aoMarcar: (profId: string, inicio: string) => void;
}) {
  const [zoom, setZoom] = useState<Zoom>(60);
  const [mostrarLivres, setMostrarLivres] = useState(false);
  const [filtro, setFiltro] = useState<Set<Situacao>>(() => new Set());
  const { verDetalhe, dialogos } = useAcoesDaAgenda();
  const rolagem = useRef<HTMLDivElement>(null);
  const [bordas, setBordas] = useState({ esq: false, dir: false });

  // Faixa de horas: da primeira à última vaga, em horas cheias; escala pelo horário mais curto
  const todas = prestadores.flatMap((p) => linhasDe(p) ?? []).filter((l) => !l.continuacao);
  const ini = todas.length ? Math.floor(Math.min(...todas.map((l) => minutos(l.inicio, tz))) / 60) * 60 : 7 * 60;
  const fim = todas.length ? Math.ceil(Math.max(...todas.map((l) => (l.fim ? minutos(l.fim, tz) : minutos(l.inicio, tz) + 30))) / 60) * 60 : 19 * 60;
  const span = Math.max(fim - ini, 60);
  const menor = todas.length ? Math.min(...todas.map((l) => (l.fim ? minutos(l.fim, tz) - minutos(l.inicio, tz) : 30)).filter((d) => d > 0)) : 30;
  const ppm = escalaDoMapa(Number.isFinite(menor) ? menor : 30, zoom);
  const largura = Math.round(span * ppm);
  const marcas = Array.from({ length: span / zoom }, (_, i) => ini + i * zoom);
  const agoraMin = dia === hoje ? minutos(agora.toISOString(), tz) : null;
  const xAgora = agoraMin != null && agoraMin >= ini && agoraMin <= fim ? (agoraMin - ini) * ppm : null;
  const algumMarca = prestadores.some((p) => p.profissional && podeMarcar(p.profissional.id));
  const livresVisiveis = mostrarLivres || filtro.has('livre');

  const medirBordas = useCallback(() => {
    const el = rolagem.current;
    if (!el) return;
    setBordas({ esq: el.scrollLeft > 4, dir: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }, []);
  useEffect(() => {
    const el = rolagem.current;
    if (!el) return;
    medirBordas();
    const ro = new ResizeObserver(medirBordas);
    ro.observe(el);
    return () => ro.disconnect();
  }, [medirBordas, largura]);

  // Abre o dia de hoje já na hora atual (uma vez por dia e zoom, sem puxar a rolagem a cada minuto)
  const xAgoraRef = useRef(xAgora);
  useEffect(() => { xAgoraRef.current = xAgora; });
  useEffect(() => {
    const el = rolagem.current;
    if (el && xAgoraRef.current != null) { el.scrollLeft = Math.max(0, xAgoraRef.current - 120); medirBordas(); }
  }, [dia, zoom, ini, largura, medirBordas]);

  const rolar = (lado: -1 | 1) => {
    const el = rolagem.current;
    if (el) el.scrollBy({ left: lado * Math.max(el.clientWidth * 0.6, 240), behavior: 'smooth' });
  };
  const alternar = (s: Situacao) => setFiltro((f) => { const n = new Set(f); if (n.has(s)) n.delete(s); else n.add(s); return n; });
  const naLegenda = ORDEM.filter((s) => contagem.get(s));
  const grade: CSSProperties = {
    width: largura,
    backgroundImage: `repeating-linear-gradient(to right, color-mix(in oklch, var(--line) ${zoom === 60 ? 100 : 70}%, transparent) 0 1px, transparent 1px ${zoom * ppm}px)`,
  };

  return (
    <div className="grid gap-3">
      {/* Título, livres, zoom e rolagem */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-ink">Mapa do dia por prestador</h3>
          <p className="text-xs text-ink-3">Passe o mouse num horário para ver os detalhes{algumMarca ? '; clique num livre para agendar' : ''}; clique num ocupado para abrir o agendamento.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-pressed={mostrarLivres} onClick={() => setMostrarLivres((v) => !v)}
            className={cn('inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors',
              mostrarLivres ? 'border-brand/40 bg-brand-soft text-brand' : 'border-line bg-surface text-ink-2 hover:bg-surface-2')}>
            {mostrarLivres ? <Eye className="size-3.5" aria-hidden /> : <EyeOff className="size-3.5" aria-hidden />}Mostrar livres
          </button>
          <div role="group" aria-label="Escala da grade" className="inline-flex h-8 rounded-md border border-line bg-surface-2/60 p-0.5">
            {([60, 30] as const).map((z) => (
              <button key={z} type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)}
                className={cn('rounded-[5px] px-2.5 text-xs font-medium tabular transition-colors',
                  zoom === z ? 'bg-surface text-brand shadow-sm' : 'text-ink-3 hover:text-ink')}>{z} min</button>
            ))}
          </div>
          <div className="inline-flex gap-0.5">
            <button type="button" aria-label="Horas anteriores" disabled={!bordas.esq} onClick={() => rolar(-1)}
              className="grid size-8 place-items-center rounded-md text-ink-2 transition-colors hover:bg-surface-2 disabled:opacity-30 disabled:hover:bg-transparent"><ChevronLeft className="size-4" /></button>
            <button type="button" aria-label="Próximas horas" disabled={!bordas.dir} onClick={() => rolar(1)}
              className="grid size-8 place-items-center rounded-md text-ink-2 transition-colors hover:bg-surface-2 disabled:opacity-30 disabled:hover:bg-transparent"><ChevronRight className="size-4" /></button>
          </div>
        </div>
      </div>

      {/* Legenda: conta cada situação; clicar destaca (e clicar de novo tira) */}
      <div role="group" aria-label="Legenda do mapa" className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]">
        {naLegenda.map((s) => {
          const ativo = filtro.has(s);
          const cor = corDaSituacao(s);
          return (
            <button key={s} type="button" aria-pressed={ativo} onClick={() => alternar(s)}
              aria-label={`${statusDe(s).rotulo}: ${contagem.get(s)}`}
              className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border py-1 pl-1.5 pr-2.5 text-xs transition-[background-color,border-color,opacity]',
                ativo ? 'border-[color:var(--c)] bg-[color-mix(in_oklch,var(--c)_12%,var(--surface))] text-ink' : 'border-line bg-surface text-ink-2 hover:bg-surface-2',
                filtro.size && !ativo && 'opacity-60')}
              style={{ '--c': cor } as CSSProperties}>
              <span aria-hidden className={cn('h-3 w-4 rounded-[3px]', s === 'livre' && 'border border-dashed')}
                style={s === 'livre'
                  ? { borderColor: `color-mix(in oklch, ${cor} 60%, transparent)` }
                  : { background: `color-mix(in oklch, ${cor} 16%, var(--surface))`, boxShadow: `inset 3px 0 0 ${cor}` }} />
              <span className="font-medium">{statusDe(s).rotulo}</span>
              <b className="tabular text-ink">{contagem.get(s)}</b>
            </button>
          );
        })}
        {filtro.size ? (
          <button type="button" onClick={() => setFiltro(new Set())}
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-brand hover:bg-brand-soft">
            <X className="size-3.5" aria-hidden />Limpar destaque
          </button>
        ) : null}
        {xAgora != null ? (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 pl-2 text-xs text-ink-3">
            <span aria-hidden className="h-3 w-0.5 rounded-full" style={{ background: VERMELHO_AGORA }} />Agora
          </span>
        ) : null}
      </div>

      <Tooltip.Provider delayDuration={120} skipDelayDuration={200}>
        <div ref={rolagem} onScroll={medirBordas}
          className="overflow-x-auto rounded-lg border border-line bg-surface [scrollbar-color:var(--line-strong)_transparent] [scrollbar-width:thin]">
          <div role="table" aria-label={`Mapa das agendas em ${diaBR(dia)}`} className="min-w-max">
            {/* Cabeçalho: horas */}
            <div role="row" className="flex border-b border-line bg-surface-2/60">
              <span role="columnheader"
                className="sticky left-0 z-20 w-[16.25rem] shrink-0 border-r border-line bg-[color-mix(in_oklch,var(--surface-2)_60%,var(--surface))] px-3 py-2 text-xs font-medium text-ink-3 sm:w-[18rem]">
                Prestador
              </span>
              <div role="columnheader" aria-label="Horas do dia" className="relative h-9 shrink-0" style={{ width: largura }}>
                {marcas.map((m) => (
                  <span key={m} className={cn('absolute top-0 flex h-full items-center border-l pl-1.5 text-[0.7rem] tabular',
                    m % 60 ? 'border-line/60 text-ink-3/80' : 'border-line font-semibold text-ink-2')}
                    style={{ left: (m - ini) * ppm }}>{hhmm(m)}</span>
                ))}
                {xAgora != null ? (
                  <span aria-hidden className="absolute bottom-0 z-[3] -translate-x-1/2" style={{ left: xAgora }}>
                    <span className="block rounded-full px-1.5 py-px text-[0.65rem] font-semibold tabular text-white shadow-sm" style={{ background: VERMELHO_AGORA }}>
                      {horaDe(agora.toISOString(), tz)}
                    </span>
                    <span className="mx-auto block size-0 border-x-4 border-t-4 border-x-transparent" style={{ borderTopColor: VERMELHO_AGORA }} />
                  </span>
                ) : null}
              </div>
            </div>

            {prestadores.map((p) => {
              const ls = linhasDe(p);
              const id = p.profissional?.id;
              const marca = !!id && podeMarcar(id);
              const ocup = pct(p.totais.ocupadas, p.totais.vagas);
              const nome = nomeDe(p);
              const local = p.profissional ? localDe(p) : '';
              const { blocos, faixas } = ls ? emFaixas(ls, tz) : { blocos: [], faixas: 1 };
              return (
                <div role="row" key={id ?? localDe(p)} className="group/linha flex border-b border-line last:border-b-0">
                  <div role="rowheader"
                    className="sticky left-0 z-20 grid w-[16.25rem] shrink-0 content-center gap-1 border-r border-line bg-surface px-3 py-2.5 transition-colors group-hover/linha:bg-[color-mix(in_oklch,var(--brand-soft)_45%,var(--surface))] sm:w-[18rem]">
                    <Dica lado="right" texto={<span className="grid gap-0.5"><b>{nome}</b>{p.especialidade?.nome ? <span>{p.especialidade.nome}</span> : null}{local ? <span>{local}</span> : null}</span>}>
                      <span className="line-clamp-2 break-words text-sm font-semibold leading-snug text-ink">{nome}</span>
                    </Dica>
                    {p.especialidade?.nome || local ? (
                      <span className="text-xs leading-snug text-ink-2">
                        {p.especialidade?.nome}{p.especialidade?.nome && local ? <span className="text-ink-3"> · </span> : null}
                        {local ? <span className="text-ink-3">{local}</span> : null}
                      </span>
                    ) : null}
                    <span className="flex items-center gap-2 text-xs text-ink-3" aria-label={`Ocupação ${ocup}%`}>
                      <span className="h-1 flex-1 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full bg-brand" style={{ width: `${ocup}%` }} /></span>
                      <span className="w-9 text-right font-medium tabular text-ink-2">{ocup}%</span>
                    </span>
                  </div>
                  <div role="cell" className="relative shrink-0 transition-colors group-hover/linha:bg-[color-mix(in_oklch,var(--brand-soft)_25%,transparent)]"
                    style={{ ...grade, height: Math.max(faixas * FAIXA + 16, 64) }}>
                    {xAgora != null ? <span aria-hidden className="pointer-events-none absolute -bottom-px top-0 z-[3] w-0.5 -translate-x-1/2" style={{ left: xAgora, background: VERMELHO_AGORA }} /> : null}
                    {carregando(p) ? <Skeleton className="absolute left-2 top-1/2 h-8 w-[min(28rem,90%)] -translate-y-1/2" /> : ls ? blocos.map((bl) => {
                      const { l, a, b } = bl;
                      const livre = l.situacao === 'livre';
                      const cor = corDaSituacao(l.situacao);
                      const w = Math.max((b - a) * ppm, MIN_SLOT) - 3;
                      const clicaLivre = livre && !l.passado && marca;
                      const abre = !livre && !!l.agendamento?.id;
                      const apagado = filtro.size > 0 && !filtro.has(l.situacao);
                      const estilo: CSSProperties = { left: (a - ini) * ppm + 1.5, width: w, top: 8 + bl.faixa * FAIXA, height: FAIXA - 6 };
                      if (!livre) {
                        estilo.background = l.situacao === 'bloqueado'
                          ? `repeating-linear-gradient(135deg, color-mix(in oklch, ${cor} 14%, transparent) 0 5px, transparent 5px 10px), color-mix(in oklch, ${cor} 8%, var(--surface))`
                          : `color-mix(in oklch, ${cor} 13%, var(--surface))`;
                        estilo.boxShadow = `inset 3px 0 0 ${cor}`;
                        estilo.borderColor = `color-mix(in oklch, ${cor} 22%, transparent)`;
                      }
                      const segunda = l.agendamento?.paciente.nome ?? (livre ? null : l.motivo ?? statusDe(l.situacao).rotulo);
                      const classe = cn('absolute flex flex-col justify-center overflow-hidden rounded-md border text-left leading-tight outline-none transition-[opacity,box-shadow,transform,background-color,border-color]',
                        livre ? cn('border-dashed pl-2 pr-1.5',
                          livresVisiveis
                            ? 'border-[color-mix(in_oklch,var(--st-livre)_45%,transparent)] bg-[color-mix(in_oklch,var(--st-livre)_5%,var(--surface))] text-[var(--st-livre)]'
                            : 'border-transparent text-transparent group-hover/linha:border-[color-mix(in_oklch,var(--st-livre)_30%,transparent)] group-hover/linha:text-[color-mix(in_oklch,var(--st-livre)_70%,transparent)] hover:!border-[color-mix(in_oklch,var(--st-livre)_55%,transparent)] hover:!bg-[color-mix(in_oklch,var(--st-livre)_6%,var(--surface))] hover:!text-[var(--st-livre)] focus-visible:!border-[var(--st-livre)] focus-visible:!text-[var(--st-livre)]')
                          : 'pl-2.5 pr-1.5',
                        l.passado && !apagado && 'opacity-60',
                        apagado && 'opacity-15',
                        (clicaLivre || abre) && 'cursor-pointer hover:z-[4] hover:-translate-y-px hover:shadow-md focus-visible:z-[4] focus-visible:ring-2 focus-visible:ring-brand/50');
                      const conteudo = (
                        <>
                          <span className="whitespace-nowrap text-xs font-semibold tabular"
                            style={livre ? undefined : { color: `color-mix(in oklch, ${cor} 72%, var(--ink))` }}>{l.hora}</span>
                          {segunda && w >= 92 ? <span className="truncate text-[0.68rem] text-ink-2">{segunda}</span> : null}
                        </>
                      );
                      const chave = `${l.inicio}-${bl.faixa}`;
                      const rotulo = `${l.hora}, ${statusDe(l.situacao).rotulo.toLowerCase()}`;
                      if (clicaLivre) {
                        return (
                          <CartaoDoHorario key={chave} bloco={bl} prestador={nome} rodape="Clique para agendar neste horário">
                            <button type="button" style={estilo} className={classe} aria-label={`Agendar ${l.hora} com ${nome}`} onClick={() => aoMarcar(id!, l.inicio)}>{conteudo}</button>
                          </CartaoDoHorario>
                        );
                      }
                      if (abre) {
                        return (
                          <CartaoDoHorario key={chave} bloco={bl} prestador={nome} rodape="Clique para abrir o agendamento">
                            <button type="button" style={estilo} className={classe} aria-label={`Ver agendamento de ${l.hora} com ${nome}`} onClick={() => verDetalhe(l.agendamento!.id!)}>{conteudo}</button>
                          </CartaoDoHorario>
                        );
                      }
                      return (
                        <CartaoDoHorario key={chave} bloco={bl} prestador={nome}
                          rodape={livre && !l.passado && id && !marca ? 'Busque um serviço deste prestador para marcar aqui' : undefined}>
                          <span style={estilo} className={classe} aria-label={rotulo}>{conteudo}</span>
                        </CartaoDoHorario>
                      );
                    }) : (
                      <div className="absolute left-2 top-1/2 flex h-8 w-[min(28rem,90%)] -translate-y-1/2 overflow-hidden rounded-md border border-line" title="Sem detalhe por horário nesta agenda">
                        {([['agendado', p.totais.ocupadas], ['livre', p.totais.livres], ['bloqueado', p.totais.bloqueadas]] as const).map(([s, n]) => n ? (
                          <span key={s} style={{ flex: n, background: `color-mix(in oklch, ${corDaSituacao(s)} 16%, var(--surface))`, boxShadow: `inset 3px 0 0 ${corDaSituacao(s)}` }}
                            className="grid place-items-center whitespace-nowrap px-2 text-xs font-semibold tabular text-ink-2">{n} {statusDe(s).rotulo.toLowerCase()}</span>
                        ) : null)}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Tooltip.Provider>
      {dialogos}
    </div>
  );
}
