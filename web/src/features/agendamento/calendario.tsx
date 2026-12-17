import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { MESES, nomeDoMes, ultimoDia } from '@/lib/datas';

export interface Feriado { data: string; nome: string; dia_semana: string; tipo: string; ja_bloqueado: boolean }

const SEMANA = [['D', 'domingo'], ['S', 'segunda'], ['T', 'terça'], ['Q', 'quarta'], ['Q', 'quinta'], ['S', 'sexta'], ['S', 'sábado']];

/**
 * Calendário do mês da busca: dias com vaga da agenda escolhida em verde (com quantas vagas), feriados marcados.
 * As setas trocam o mês e refazem a busca, como no front atual.
 */
export function CalendarioMes({ mes, hoje, vagas, feriados, selecionado, aoEscolher, aoMudarMes, carregando }: {
  mes: string; hoje: string; vagas: Map<string, number>; feriados: Feriado[]; selecionado: string;
  aoEscolher: (dia: string) => void; aoMudarMes: (n: number) => void; carregando?: boolean;
}) {
  const [a, m] = mes.split('-').map(Number);
  const vazios = new Date(Date.UTC(a, m - 1, 1)).getUTCDay();
  const fer = new Map(feriados.map((f) => [f.data, f]));
  const titulo = nomeDoMes(mes);

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold capitalize text-ink" aria-live="polite">{titulo}</h3>
        <div className="flex gap-1">
          <button type="button" onClick={() => aoMudarMes(-1)} disabled={mes <= hoje.slice(0, 7)} aria-label="Mês anterior"
            className="grid size-control place-items-center rounded-md text-ink-2 hover:bg-surface-2 disabled:opacity-35"><ChevronLeft className="size-5" /></button>
          <button type="button" onClick={() => aoMudarMes(1)} aria-label="Próximo mês"
            className="grid size-control place-items-center rounded-md text-ink-2 hover:bg-surface-2"><ChevronRight className="size-5" /></button>
        </div>
      </div>
      <div role="grid" aria-label={`Calendário de ${titulo}`} aria-busy={carregando || undefined}
        className={cn('grid grid-cols-7 gap-1 text-center transition-opacity', carregando && 'opacity-60')}>
        {SEMANA.map(([l, n], i) => <span key={i} role="columnheader" aria-label={n} className="py-1 text-xs font-medium text-ink-3">{l}</span>)}
        {Array.from({ length: vazios }, (_, i) => <span key={`v${i}`} aria-hidden />)}
        {Array.from({ length: ultimoDia(mes) }, (_, i) => {
          const d = i + 1;
          const iso = `${mes}-${String(d).padStart(2, '0')}`;
          const n = vagas.get(iso) ?? 0;
          const f = fer.get(iso);
          const passado = iso < hoje;
          const sel = selecionado === iso;
          const dica = [iso === hoje ? 'hoje' : '', f?.nome, n ? `${n} vaga(s) na amostra` : ''].filter(Boolean).join(' · ');
          return (
            <button key={iso} type="button" role="gridcell" disabled={!n} onClick={() => aoEscolher(iso)} aria-pressed={sel}
              aria-label={`${d} de ${MESES[m - 1]}${dica ? `, ${dica}` : ''}`} title={dica || undefined}
              className={cn(
                'relative grid aspect-square min-h-10 place-items-center rounded-md text-sm tabular transition-colors',
                passado && 'text-ink-3/60',
                !n && !passado && 'text-ink-3',
                n && 'bg-[var(--st-confirmado-bg)] font-semibold text-[var(--st-confirmado)] hover:ring-2 hover:ring-[var(--st-confirmado)]/40',
                sel && 'bg-[var(--st-confirmado)] text-white ring-2 ring-[var(--st-confirmado)] ring-offset-2 ring-offset-surface hover:ring-[var(--st-confirmado)]',
                iso === hoje && !sel && 'outline outline-2 -outline-offset-2 outline-brand/50',
              )}>
              <span>{d}</span>
              {f ? <span aria-hidden className="absolute bottom-1 size-1.5 rounded-full bg-[var(--st-aguardando)]" /> : null}
            </button>
          );
        })}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-3" aria-label="Legenda do calendário">
        <li className="flex items-center gap-1.5"><span className="size-3 rounded-sm bg-[var(--st-confirmado-bg)] ring-1 ring-[var(--st-confirmado)]/40" />Com vaga</li>
        <li className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-[var(--st-aguardando)]" />Feriado</li>
        <li className="flex items-center gap-1.5"><span className="size-3 rounded-sm outline outline-2 -outline-offset-2 outline-brand/50" />Hoje</li>
      </ul>
    </div>
  );
}

export function ListaFeriados({ mes, feriados }: { mes: string; feriados: Feriado[] }) {
  const doMes = feriados.filter((f) => f.data.startsWith(mes));
  const lista = doMes.length ? doMes : feriados.filter((f) => f.data > `${mes}-31`).slice(0, 3);
  return (
    <div className="grid gap-2 text-sm">
      {!doMes.length ? <p className="text-ink-3">Nenhum feriado nacional em {nomeDoMes(mes)}.{lista.length ? ' Próximos:' : ''}</p> : null}
      <ul className="grid gap-1.5">
        {lista.map((f) => (
          <li key={f.data} className="rounded-md bg-surface-2 px-3 py-2">
            <span className="tabular font-semibold text-ink">{f.data.split('-').reverse().join('/')}</span>
            <span className="text-ink-2"> · {f.dia_semana} · {f.nome}</span>
            {f.tipo === 'facultativo' ? <span className="text-ink-3"> (ponto facultativo)</span> : null}
            {f.ja_bloqueado ? <span className="text-ink-3"> · agenda bloqueada</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
