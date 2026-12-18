import { useState, type ReactNode } from 'react';
import {
  flexRender, getCoreRowModel, getFacetedUniqueValues, getFilteredRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type ColumnFiltersState, type Row, type SortingState,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cn } from '@/lib/cn';

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    /** Mostra o filtro "TODOS" no título da coluna (valores distintos da coluna). */
    filtro?: boolean;
    /** Filtro por dia (dd/mm/aaaa) no título da coluna; a coluna define o filterFn que compara o dia. */
    filtroDia?: boolean;
    /** Alinhamento (números à direita). */
    alinhar?: 'esquerda' | 'direita' | 'centro';
    className?: string;
  }
}

export interface DataTableProps<T> {
  colunas: ColumnDef<T, unknown>[];
  dados: T[];
  vazio?: ReactNode;
  /** Rótulo da tabela para leitores de tela. */
  rotulo: string;
  aoClicarLinha?: (linha: T) => void;
  linhaSelecionada?: (linha: T) => boolean;
  classeLinha?: (linha: T) => string | undefined;
  ordemInicial?: SortingState;
  rodape?: (filtradas: Row<T>[]) => ReactNode;
  className?: string;
  /** Classes da caixa que rola (por exemplo, uma altura máxima para o cabeçalho ficar parado). */
  classeRolagem?: string;
  /** Linhas mais baixas (listas longas e densas). */
  densa?: boolean;
}

/**
 * Tabela com ordenação ao clicar no título e filtro TODOS por coluna. Cabeçalho fixo e rolagem lateral no celular;
 * a linha clicável também abre com Enter ou espaço.
 */
export function DataTable<T>({
  colunas, dados, vazio = 'Nada aqui.', rotulo, aoClicarLinha, linhaSelecionada, classeLinha, ordemInicial = [], rodape, className, classeRolagem, densa,
}: DataTableProps<T>) {
  const [sorting, setSorting] = useState<SortingState>(ordemInicial);
  const [filtros, setFiltros] = useState<ColumnFiltersState>([]);
  // eslint-disable-next-line react-hooks/incompatible-library -- a tabela redesenha a cada mudança de estado, como esperado
  const table = useReactTable({
    data: dados, columns: colunas, state: { sorting, columnFilters: filtros },
    onSortingChange: setSorting, onColumnFiltersChange: setFiltros,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getFilteredRowModel: getFilteredRowModel(),
    getFacetedUniqueValues: getFacetedUniqueValues(),
    defaultColumn: { filterFn: 'equalsString' },
  });
  const linhas = table.getRowModel().rows;
  const alinhar = { esquerda: 'text-left', direita: 'text-right', centro: 'text-center' };

  return (
    <div className={cn('min-w-0', className)}>
      <div className={cn('overflow-x-auto rounded-lg border border-line bg-surface', classeRolagem)}>
        <table className="w-full border-collapse text-sm" aria-label={rotulo}>
          <thead className="sticky top-0 z-[1] bg-surface-2">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((h) => {
                  const meta = h.column.columnDef.meta;
                  const ord = h.column.getIsSorted();
                  const Seta = ord === 'asc' ? ArrowUp : ord === 'desc' ? ArrowDown : ArrowUpDown;
                  const titulo = flexRender(h.column.columnDef.header, h.getContext());
                  const valores = meta?.filtro
                    ? [...h.column.getFacetedUniqueValues().keys()].map(String).sort((a, b) => a.localeCompare(b, 'pt-BR'))
                    : [];
                  return (
                    <th
                      key={h.id}
                      scope="col"
                      aria-sort={ord === 'asc' ? 'ascending' : ord === 'desc' ? 'descending' : undefined}
                      className={cn('border-b border-line px-3 py-2 align-top text-xs font-semibold uppercase tracking-wide text-ink-3',
                        alinhar[meta?.alinhar ?? 'esquerda'], meta?.className)}
                    >
                      {h.column.getCanSort() ? (
                        <button type="button" onClick={h.column.getToggleSortingHandler()}
                          className="inline-flex items-center gap-1 rounded hover:text-ink">
                          {titulo}<Seta aria-hidden className={cn('size-3.5', !ord && 'opacity-40')} />
                        </button>
                      ) : titulo}
                      {meta?.filtro ? (
                        <select
                          aria-label={`Filtrar ${typeof h.column.columnDef.header === 'string' ? h.column.columnDef.header.toLowerCase() : 'coluna'}`}
                          value={(h.column.getFilterValue() as string) ?? ''}
                          onChange={(e) => h.column.setFilterValue(e.target.value || undefined)}
                          className="mt-1 block h-7 w-full min-w-24 rounded-[6px] border border-line bg-surface px-1.5 text-xs font-normal normal-case tracking-normal text-ink"
                        >
                          <option value="">TODOS</option>
                          {valores.map((v) => <option key={v} value={v}>{v}</option>)}
                        </select>
                      ) : null}
                      {meta?.filtroDia ? (
                        <input type="date"
                          aria-label={`Filtrar ${typeof h.column.columnDef.header === 'string' ? h.column.columnDef.header.toLowerCase() : 'coluna'}`}
                          value={(h.column.getFilterValue() as string) ?? ''}
                          onChange={(e) => h.column.setFilterValue(e.target.value || undefined)}
                          className="mt-1 block h-7 w-full min-w-32 rounded-[6px] border border-line bg-surface px-1.5 text-xs font-normal normal-case tracking-normal text-ink"
                        />
                      ) : null}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {linhas.length ? linhas.map((r) => {
              const sel = linhaSelecionada?.(r.original);
              return (
                <tr
                  key={r.id}
                  tabIndex={aoClicarLinha ? 0 : undefined}
                  aria-selected={aoClicarLinha ? !!sel : undefined}
                  onClick={aoClicarLinha ? () => aoClicarLinha(r.original) : undefined}
                  onKeyDown={aoClicarLinha ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); aoClicarLinha(r.original); } } : undefined}
                  className={cn('border-b border-line last:border-b-0 transition-colors',
                    aoClicarLinha && 'cursor-pointer hover:bg-surface-2',
                    sel && 'bg-brand-soft hover:bg-brand-soft shadow-[inset_3px_0_0_var(--brand)]',
                    classeLinha?.(r.original))}
                >
                  {r.getVisibleCells().map((c) => (
                    <td key={c.id} className={cn(densa ? 'px-3 py-1' : 'h-row px-3 py-1.5', 'align-middle text-ink', alinhar[c.column.columnDef.meta?.alinhar ?? 'esquerda'],
                      c.column.columnDef.meta?.className)}>
                      {flexRender(c.column.columnDef.cell, c.getContext())}
                    </td>
                  ))}
                </tr>
              );
            }) : (
              <tr><td colSpan={colunas.length} className="px-3 py-8 text-center text-ink-3">{vazio}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {rodape ? rodape(linhas) : null}
    </div>
  );
}
