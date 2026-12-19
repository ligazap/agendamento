import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ChevronLeft, ChevronRight, FileText, UserRound } from 'lucide-react';
import { buscarHistorico, type Historico } from '@/api/agendamento';
import { useMe } from '@/app/sessao';
import { DataTable } from '@/components/ui/data-table';
import { Skeleton } from '@/components/ui/skeleton';
import { DetalheAgendamento } from '@/features/agenda/dialogos';
import { cn } from '@/lib/cn';
import { cpfFormatado, diaDe, quando } from '@/lib/datas';
import { TOM_COR, statusDe } from '@/lib/status';

/** Tipo de agendamento como na tela de referência: consultas, cirurgias e o resto (exames e medicação) como ambulatorial. */
const TIPO: Record<string, string> = { consulta: 'Consulta', cirurgia: 'Cirúrgico', exame: 'Ambulatorial', medicacao: 'Ambulatorial' };

type Agendamento = Historico['agendamentos'][number];
type Linha = Agendamento & {
  tipoTxt: string; statusTxt: string; unidadeTxt: string; esp: string; prest: string; por: string;
};

/** Texto que quebra em até duas linhas, com o texto inteiro ao passar o mouse. */
const Longo = ({ texto }: { texto: string }) => <span title={texto} className="line-clamp-2 break-words">{texto}</span>;

/** Campo só de leitura do bloco do paciente, no formato de caixa da tela de referência. */
function Campo({ rotulo, valor, className }: { rotulo: string; valor?: string | null; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-xs font-medium text-ink-3">{rotulo}</dt>
      <dd title={valor ?? undefined} className="mt-1 flex h-9 items-center truncate rounded-md border border-line bg-surface-2/60 px-3 text-sm text-ink">{valor || ''}</dd>
    </div>
  );
}

/**
 * Histórico de agendamento do paciente (ADR-223), numa guia própria: /pacientes/:id/historico-agendamentos.
 * Cabeçalho com voltar e trilha, bloco de identificação do paciente e a grade densa com ordenação e filtro TODOS por
 * coluna, filtro por dia de atualização e o total de registros. Só lê GET /patients/:id/appointments.
 */
export function PaginaHistorico() {
  const { id = '' } = useParams();
  const tz = useMe().fuso_horario;
  const navegar = useNavigate();
  const [detalhe, setDetalhe] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['historico', id], queryFn: () => buscarHistorico(id), enabled: !!id });
  const pc = q.data?.paciente;

  const linhas: Linha[] = useMemo(() => (q.data?.agendamentos ?? []).map((a) => ({
    ...a,
    tipoTxt: TIPO[a.tipo] ?? a.tipo,
    statusTxt: statusDe(a.status).rotulo.toUpperCase(),
    unidadeTxt: a.unidade ?? '—',
    esp: a.especialidade ?? '—',
    prest: a.prestador?.nome ?? '—',
    por: a.atualizado_por ?? '—',
  })), [q.data]);

  const colunas: ColumnDef<Linha, unknown>[] = [
    {
      accessorKey: 'inicio', header: 'Data do agendamento',
      cell: (c) => <span className="whitespace-nowrap tabular">{quando(c.row.original.inicio, tz)}</span>,
    },
    {
      accessorKey: 'tipoTxt', header: 'Tipo de agendamento', meta: { filtro: true },
      cell: (c) => <>{c.row.original.tipoTxt}{c.row.original.encaixe ? <span className="block text-xs text-ink-3">encaixe</span> : null}</>,
    },
    {
      accessorKey: 'statusTxt', header: 'Status', meta: { filtro: true },
      cell: (c) => (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold tracking-wide">
          <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: TOM_COR[statusDe(c.row.original.status).tom] }} />
          {c.row.original.statusTxt}
        </span>
      ),
    },
    { accessorKey: 'unidadeTxt', header: 'Unidade', meta: { filtro: true }, cell: (c) => <Longo texto={c.row.original.unidadeTxt} /> },
    { accessorKey: 'esp', header: 'Especialidade', meta: { filtro: true }, cell: (c) => <Longo texto={c.row.original.esp} /> },
    { accessorKey: 'prest', header: 'Prestador', meta: { filtro: true }, cell: (c) => <Longo texto={c.row.original.prest} /> },
    { accessorKey: 'servico', header: 'Serviço', meta: { filtro: true, className: 'min-w-48' }, cell: (c) => <Longo texto={c.row.original.servico} /> },
    { accessorKey: 'plano', header: 'Plano', meta: { filtro: true }, cell: (c) => <Longo texto={c.row.original.plano} /> },
    { accessorKey: 'por', header: 'Atualizado por', meta: { filtro: true }, cell: (c) => <Longo texto={c.row.original.por} /> },
    {
      accessorKey: 'atualizado_em', header: 'Data de atualização', meta: { filtroDia: true },
      filterFn: (row, _col, dia: string) => diaDe(row.original.atualizado_em, tz) === dia,
      cell: (c) => <span className="whitespace-nowrap tabular">{quando(c.row.original.atualizado_em, tz)}</span>,
    },
    {
      id: 'acoes', header: 'Ações', enableSorting: false, meta: { alinhar: 'centro' },
      cell: ({ row: { original: a } }) => {
        const obs = a.motivo_cancelamento;
        const rotulo = `Detalhes do agendamento de ${quando(a.inicio, tz)}${obs ? `. Observação: ${obs}` : ''}`;
        return a.id ? (
          <button type="button" title={obs ? `Observação: ${obs}` : 'Ver detalhes'} aria-label={rotulo} onClick={() => setDetalhe(a.id!)}
            className={cn('grid size-8 place-items-center rounded-md transition-colors hover:bg-brand-soft',
              obs ? 'text-brand' : 'text-ink-3/60 hover:text-brand')}>
            <FileText className="size-4" aria-hidden />
          </button>
        ) : null;
      },
    },
  ];

  const voltar = () => { if (window.history.length > 1) void navegar(-1); else void navegar('/pacientes'); };

  return (
    <div className="grid gap-4">
      <header className="flex items-center gap-3">
        <button type="button" onClick={voltar} aria-label="Voltar"
          className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand text-brand-ink shadow-sm transition-colors hover:bg-brand-strong">
          <ChevronLeft className="size-5" aria-hidden />
        </button>
        <div className="min-w-0">
          <h1 className="text-xl font-[680] tracking-tight text-ink">Histórico de agendamento</h1>
          <nav aria-label="Trilha" className="text-sm">
            <ol className="flex flex-wrap items-center gap-1 text-ink-2">
              <li><Link to="/" className="text-brand hover:underline">Início</Link></li>
              <li aria-hidden><ChevronRight className="size-3.5 text-ink-3" /></li>
              <li><Link to="/pacientes" className="text-brand hover:underline">Detalhes do paciente</Link></li>
              <li aria-hidden><ChevronRight className="size-3.5 text-ink-3" /></li>
              <li aria-current="page">Histórico de agendamento</li>
            </ol>
          </nav>
        </div>
      </header>

      {/* Identificação do paciente */}
      <section aria-label="Identificação do paciente" className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-4 shadow-sm sm:flex-row">
        <span aria-hidden className="grid size-24 shrink-0 place-items-center self-start rounded-lg bg-surface-2 text-ink-3"><UserRound className="size-12" /></span>
        {q.isPending ? <Skeleton className="h-28 flex-1" /> : (
          <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-12">
            <Campo rotulo="Nº arquivo / prontuário" valor={pc?.prontuario} className="lg:col-span-2" />
            <Campo rotulo="CPF" valor={cpfFormatado(pc?.cpf)} className="lg:col-span-2" />
            <Campo rotulo="Convênio" valor={pc ? [pc.convenio ?? 'Particular', pc.plano].filter(Boolean).join(' · ') : ''} className="col-span-2 lg:col-span-3" />
            <Campo rotulo="Acomodação" valor={pc?.acomodacao ? pc.acomodacao[0].toUpperCase() + pc.acomodacao.slice(1) : null} className="lg:col-span-3" />
            <Campo rotulo="CNS" valor={pc?.cns} className="lg:col-span-2" />
            <Campo rotulo="Nome completo" valor={pc?.nome} className="col-span-2 lg:col-span-6" />
            <Campo rotulo="Nome social" valor={pc?.nome_social} className="col-span-2 lg:col-span-6" />
          </dl>
        )}
      </section>

      {/* Agendamentos */}
      <section aria-label="Agendamentos do paciente" className="rounded-xl border border-line bg-surface p-3 shadow-sm">
        {q.isPending ? <div className="grid gap-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-10" />)}</div>
          : q.isError ? <p role="alert" className="p-2 text-sm text-[var(--st-urgente)]">{(q.error as Error).message}</p>
          : (
            <DataTable rotulo="Histórico de agendamentos do paciente" colunas={colunas} dados={linhas} densa
              ordemInicial={[{ id: 'inicio', desc: true }]} vazio="Este paciente ainda não tem agendamentos."
              classeRolagem="max-h-[calc(100dvh-24rem)] min-h-64 overflow-y-auto [scrollbar-width:thin]"
              rodape={(filtradas) => (
                <p className="px-1 pt-3 text-sm font-semibold text-ink" aria-live="polite">
                  Total de registros: <span className="tabular">{filtradas.length}</span>
                  {q.data && q.data.total > linhas.length
                    ? <span className="ml-2 font-normal text-ink-3">(os {linhas.length} mais recentes de {q.data.total})</span> : null}
                </p>
              )} />
          )}
      </section>
      <DetalheAgendamento id={detalhe} aoFechar={() => setDetalhe(null)} />
    </div>
  );
}
