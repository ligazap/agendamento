import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { BellRing, CalendarClock, Hourglass, ListOrdered, RefreshCw, Siren } from 'lucide-react';
import { buscarFilaEspera, type PedidoEspera } from '@/api/espera';
import { useMe } from '@/app/sessao';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { CardNumero } from '@/components/ui/numero';
import { CabecalhoPagina, Vazio } from '@/components/ui/pagina';
import { Skeleton } from '@/components/ui/skeleton';
import { diaBR, hojeEm, quando, telefoneFormatado } from '@/lib/datas';
import { statusDe } from '@/lib/status';

export const TIPO_ESPERA: Record<string, string> = { consulta: 'Consulta', exame: 'Exame', cirurgia: 'Cirurgia', medicacao: 'Medicação' };
export const PERIODO: Record<string, string> = { manha: 'manhã', tarde: 'tarde', qualquer: 'qualquer horário' };
export const ORIGEM: Record<string, string> = { whatsapp_ia: 'WhatsApp', recepcao: 'Recepção', sistema: 'Sistema' };

/**
 * Fila de espera (aba "Fila de espera" do front atual): quem aguarda vaga, na ordem em que a API oferece as vagas
 * (prazo clínico perto do fim, prioridade, prazo e chegada). Só leitura, como hoje: a inclusão vem do WhatsApp e da
 * API, e o prazo clínico é definido na tela própria. Toda a equipe vê.
 */
export function PaginaEspera() {
  const { fuso_horario: tz } = useMe();
  const hoje = hojeEm(tz);
  const q = useQuery({ queryKey: ['fila-espera'], queryFn: buscarFilaEspera, refetchInterval: 60_000 });
  const fila = useMemo(() => q.data?.fila ?? [], [q.data]);
  const n = (f: (p: PedidoEspera) => boolean) => fila.filter(f).length;

  const colunas = useMemo<ColumnDef<PedidoEspera, unknown>[]>(() => [
    {
      id: 'posicao', header: '#', enableSorting: false, meta: { className: 'w-10' },
      cell: ({ row }) => <span className="tabular text-ink-3">{row.index + 1}</span>,
    },
    {
      id: 'prioridade', header: 'Prioridade', accessorFn: (p) => statusDe(p.prioridade).rotulo, meta: { filtro: true },
      cell: ({ row: { original: p } }) => <StatusBadge status={p.prioridade} />,
    },
    {
      id: 'paciente', header: 'Paciente', accessorFn: (p) => p.paciente,
      cell: ({ row: { original: p } }) => (
        <div className="min-w-44"><span className="font-medium">{p.paciente}</span>
          {p.telefone ? <span className="block text-xs text-ink-3">{telefoneFormatado(p.telefone)}</span> : null}</div>
      ),
    },
    {
      id: 'tipo', header: 'Pedido', accessorFn: (p) => TIPO_ESPERA[p.tipo] ?? p.tipo, meta: { filtro: true },
      cell: ({ row: { original: p } }) => (
        <div>{TIPO_ESPERA[p.tipo] ?? p.tipo}{p.procedimento ?? p.especialidade ? <> · {p.procedimento ?? p.especialidade}</> : null}
          <span className="block text-xs text-ink-3">período: {PERIODO[p.periodo] ?? p.periodo}</span></div>
      ),
    },
    {
      id: 'prazo', header: 'Prazo clínico', accessorFn: (p) => p.prazo_clinico ?? '9999',
      cell: ({ row: { original: p } }) => p.prazo_clinico ? (
        <div className={p.prazo_clinico < hoje ? 'font-medium text-danger' : undefined}>
          {diaBR(p.prazo_clinico)}{p.prazo_clinico < hoje ? ' (vencido)' : ''}
          {p.motivo_prazo ? <span className="block text-xs font-normal text-ink-3">{p.motivo_prazo}</span> : null}
        </div>
      ) : <span className="text-ink-3">sem prazo</span>,
    },
    {
      id: 'origem', header: 'Origem', accessorFn: (p) => ORIGEM[p.origem] ?? p.origem, meta: { filtro: true },
      cell: ({ row: { original: p } }) => <span>{ORIGEM[p.origem] ?? p.origem}</span>,
    },
    {
      id: 'desde', header: 'Na fila desde', accessorFn: (p) => p.created_at,
      cell: ({ row: { original: p } }) => <span className="tabular">{quando(p.created_at, tz)}</span>,
    },
    {
      id: 'situacao', header: 'Situação', accessorFn: (p) => statusDe(p.status).rotulo, meta: { filtro: true },
      cell: ({ row: { original: p } }) => (
        <div className="space-y-1"><StatusBadge status={p.status} />
          {p.notified_at ? <span className="block text-xs text-ink-3">avisado {quando(p.notified_at, tz)}</span> : null}</div>
      ),
    },
  ], [tz, hoje]);

  return (
    <div>
      <CabecalhoPagina titulo="Fila de espera" trilha="Atendimento"
        descricao="Quem aguarda vaga, na ordem em que as vagas liberadas são oferecidas. Quando uma vaga abre, os primeiros compatíveis são avisados pelo WhatsApp."
        acoes={<Button size="sm" variant="secondary" carregando={q.isFetching && !q.isPending} onClick={() => void q.refetch()}><RefreshCw aria-hidden />Atualizar</Button>} />

      <section aria-label="Resumo da fila de espera" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <CardNumero rotulo="Na fila" valor={fila.length} tom="aguardando" icone={<ListOrdered />} />
        <CardNumero rotulo="Urgentes" valor={n((p) => p.prioridade === 'urgente')} tom="urgente" icone={<Siren />} />
        <CardNumero rotulo="Prazo vencido" valor={n((p) => !!p.prazo_clinico && p.prazo_clinico < hoje)} tom="falta" icone={<CalendarClock />} />
        <CardNumero rotulo="Avisados da vaga" valor={n((p) => p.status === 'notificado')} tom="atendimento" icone={<BellRing />} />
      </section>

      {q.isPending ? <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div>
        : q.isError ? <p role="alert" className="text-sm font-medium text-danger">{q.error.message}</p>
        : fila.length ? <DataTable rotulo="Fila de espera" colunas={colunas} dados={fila} />
        : <Vazio icone={<Hourglass />} titulo="Ninguém na fila de espera" texto="Os pedidos aparecem aqui quando o paciente pede vaga pelo WhatsApp ou pela API." />}
    </div>
  );
}
