import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { CalendarPlus, ChevronLeft, ChevronRight, ClipboardList, RefreshCw } from 'lucide-react';
import {
  autorizarGuia, buscarAgenda, cancelar, confirmar, mudarStatus, registrarChegada, validarPrescricao, type ItemAgenda,
} from '@/api/agenda';
import { useMe } from '@/app/sessao';
import { pode } from '@/app/papeis';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Field, Input, Select } from '@/components/ui/field';
import { StatusBadge } from '@/components/ui/badge';
import { CabecalhoPagina, Vazio } from '@/components/ui/pagina';
import { Skeleton } from '@/components/ui/skeleton';
import { useAviso } from '@/components/ui/toast';
import { diaBR, diaDaSemana, hojeEm, horaDe } from '@/lib/datas';
import { statusDe } from '@/lib/status';
import { cn } from '@/lib/cn';
import { acoesPara, agruparPorTipo, contarPorStatus, ROTULO_ACAO, ROTULO_TIPO, type Acao } from './acoes';
import { Alerta, DetalheAgendamento, FormularioAcao, type Formulario } from './dialogos';

const STATUS_FILTRO = ['agendado', 'confirmado', 'em_atendimento', 'realizado', 'faltou', 'cancelado', 'reagendado'];
const somarDias = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/**
 * Agenda do dia (aba "Agenda" do front atual): os agendamentos de um dia agrupados por tipo, com a situação,
 * o financeiro e as ações de cada perfil. Todos os perfis da equipe veem; as ações seguem as permissões da API.
 */
export function PaginaAgenda() {
  const me = useMe();
  const tz = me.fuso_horario;
  const hoje = hojeEm(tz);
  const cliente = useQueryClient();
  const avisar = useAviso();
  const [dia, setDia] = useState(hoje);
  const [tipo, setTipo] = useState('');
  const [status, setStatus] = useState('');
  const [detalhe, setDetalhe] = useState<string | null>(null);
  const [form, setForm] = useState<{ tipo: Formulario; item: ItemAgenda } | null>(null);

  const chave = ['agenda-lista', dia, tipo, status] as const;
  const q = useQuery({ queryKey: chave, queryFn: () => buscarAgenda({ data: dia, tipo, status }), enabled: /^\d{4}-\d{2}-\d{2}$/.test(dia) });
  const lista = useMemo(() => q.data?.agendamentos ?? [], [q.data]);
  const grupos = useMemo(() => agruparPorTipo(lista), [lista]);
  const contagem = useMemo(() => contarPorStatus(lista), [lista]);

  const acao = useMutation({
    mutationFn: async ({ acao, item, campos = {} }: { acao: Acao; item: ItemAgenda; campos?: Record<string, string> }): Promise<string> => {
      switch (acao) {
        case 'confirmar': await confirmar(item.id); return 'Presença confirmada';
        case 'checkin': await mudarStatus(item.id, 'em_atendimento'); return 'Check-in feito';
        case 'realizado': await mudarStatus(item.id, 'realizado'); return 'Atendimento marcado como realizado';
        case 'falta': { const r = await mudarStatus(item.id, 'faltou', 'Não compareceu'); return r.taxa?.mensagem ?? 'Falta registrada'; }
        case 'cancelar': {
          const r = await cancelar(item.id, { motivo_id: campos.motivo_id, motivo: campos.motivo });
          return `Cancelado. Itens estornados: ${r.estoque_estornado_itens}; fila notificada: ${r.fila_espera_notificados}${r.taxa ? `. ${r.taxa.mensagem}` : ''}`;
        }
        case 'chegada': { const r = await registrarChegada({ protocolo: item.protocolo, prioridade: campos.prioridade }); return `Senha ${r.senha} · ${r.sala.nome}`; }
        case 'farmacia':
          await validarPrescricao(item.id, { status: (campos.status as 'validado' | 'reprovado') ?? 'validado', motivo: campos.motivo });
          return 'Parecer da farmácia registrado';
        case 'guia':
          await autorizarGuia(item.id, { status: (campos.status as 'autorizado' | 'negado') ?? 'autorizado', numero_guia: campos.numero_guia, senha: campos.senha, motivo: campos.motivo });
          return 'Autorização registrada';
      }
    },
    onSuccess: (msg, v) => {
      avisar(msg, { tipo: 'ok' });
      setForm(null);
      void cliente.invalidateQueries({ queryKey: ['agenda-lista'] });
      void cliente.invalidateQueries({ queryKey: ['agenda-dia'] });
      void cliente.invalidateQueries({ queryKey: ['fila'] });
      void cliente.invalidateQueries({ queryKey: ['agendamento', v.item.id] });
    },
    onError: (e, v) => { if (!['cancelar', 'chegada', 'farmacia', 'guia'].includes(v.acao)) avisar(e.message, { tipo: 'erro' }); },
  });

  const executar = (a: Acao, item: ItemAgenda) => {
    acao.reset();
    if (a === 'cancelar' || a === 'chegada' || a === 'farmacia' || a === 'guia') setForm({ tipo: a, item });
    else acao.mutate({ acao: a, item });
  };

  const colunas = useMemo<ColumnDef<ItemAgenda, unknown>[]>(() => [
    {
      id: 'horario', header: 'Horário', accessorFn: (a) => a.start_at, meta: { className: 'w-28' },
      cell: ({ row: { original: a } }) => (
        <div className="tabular-nums"><b>{horaDe(a.start_at, tz)}</b>–{horaDe(a.end_at, tz)}<span className="block text-xs text-ink-3">{a.protocolo}</span></div>
      ),
    },
    {
      id: 'paciente', header: 'Paciente', accessorFn: (a) => a.paciente,
      cell: ({ row: { original: a } }) => (
        <div><span className="font-medium">{a.paciente}</span>
          <span className="block text-xs text-ink-3">{a.prontuario}{a.origem === 'whatsapp_ia' ? ' · pelo WhatsApp' : ''}</span></div>
      ),
    },
    {
      id: 'procedimento', header: 'Procedimento', accessorFn: (a) => a.procedimento,
      cell: ({ row: { original: a } }) => (
        <div className="min-w-48">
          {a.procedimento}{a.protocolo_terapeutico ? <b> {a.protocolo_terapeutico}</b> : null}{a.fracao ? <b> fração {a.fracao}/{a.fracoes}</b> : null}
          <span className="block text-xs text-ink-3">{a.subtipo}{a.encaixe_motivo ? ` · ${a.encaixe_motivo}` : ''}</span>
          {(a.alertas_estoque ?? []).map((x) => <span key={x} className="block text-xs text-[var(--st-urgente)]">⚠ {x}</span>)}
        </div>
      ),
    },
    {
      id: 'recurso', header: 'Recurso', accessorFn: (a) => a.profissional ?? a.sala, meta: { filtro: true },
      cell: ({ row: { original: a } }) => (
        <div>{a.profissional ?? '—'}<span className="block text-xs text-ink-3">{[a.sala, a.poltrona, a.equipamento].filter(Boolean).join(' · ')}</span></div>
      ),
    },
    {
      id: 'situacao', header: 'Situação', accessorFn: (a) => statusDe(a.status).rotulo, meta: { filtro: true },
      cell: ({ row: { original: a } }) => (
        <div className="space-y-1"><StatusBadge status={a.status} />
          {a.validacao_farmaceutica !== 'nao_aplicavel' ? <span className="block text-xs text-ink-3">farmácia: {statusDe(a.validacao_farmaceutica).rotulo.toLowerCase()}</span> : null}
        </div>
      ),
    },
    {
      id: 'financeiro', header: 'Financeiro', accessorFn: (a) => a.convenio,
      cell: ({ row: { original: a } }) => (
        <div className="space-y-1">{a.status_financeiro ? <StatusBadge status={a.status_financeiro} /> : null}<span className="block text-xs text-ink-3">{a.convenio}</span></div>
      ),
    },
    {
      id: 'acoes', header: () => <span className="sr-only">Ações</span>, enableSorting: false,
      cell: ({ row: { original: a } }) => (
        <div className="flex min-w-max flex-wrap gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => setDetalhe(a.id)} aria-label={`Detalhes de ${a.paciente}, ${horaDe(a.start_at, tz)}`}>Detalhes</Button>
          {acoesPara(a, me.papel, dia === hoje).map((x) => (
            <Button key={x} size="sm" variant={x === 'cancelar' || x === 'falta' ? 'secondary' : 'soft'}
              carregando={acao.isPending && acao.variables?.item.id === a.id && acao.variables.acao === x}
              onClick={() => executar(x, a)} aria-label={`${ROTULO_ACAO[x]}: ${a.paciente}, ${horaDe(a.start_at, tz)}`}>
              {ROTULO_ACAO[x]}
            </Button>
          ))}
        </div>
      ),
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- executar só muda junto com acao
  ], [tz, me.papel, dia, hoje, acao.isPending, acao.variables]);

  return (
    <div>
      <CabecalhoPagina titulo="Agenda do dia" trilha="Atendimento"
        descricao="Os agendamentos do dia por tipo, com a situação, o financeiro e as ações do seu perfil."
        acoes={pode(me.papel, ['recepcao']) ? (
          <Button asChild size="sm"><Link to="/agendamento"><CalendarPlus aria-hidden />Novo agendamento</Link></Button>
        ) : undefined} />

      <Card className="mb-5 p-4">
        <form className="flex flex-wrap items-end gap-3" aria-label="Filtros da agenda do dia" onSubmit={(e) => { e.preventDefault(); void q.refetch(); }}>
          <div className="flex items-end gap-1.5">
            <Button type="button" variant="secondary" size="icon" aria-label="Dia anterior" onClick={() => setDia((d) => somarDias(d, -1))}><ChevronLeft aria-hidden /></Button>
            <Field rotulo="Dia" className="w-40">{(p) => <Input {...p} type="date" value={dia} onChange={(e) => setDia(e.target.value)} />}</Field>
            <Button type="button" variant="secondary" size="icon" aria-label="Próximo dia" onClick={() => setDia((d) => somarDias(d, 1))}><ChevronRight aria-hidden /></Button>
            {dia !== hoje ? <Button type="button" variant="ghost" onClick={() => setDia(hoje)}>Hoje</Button> : null}
          </div>
          <Field rotulo="Tipo" className="w-52">{(p) => (
            <Select {...p} value={tipo} onChange={(e) => setTipo(e.target.value)}>
              <option value="">Todas as agendas</option>
              <option value="consulta">Consultas</option><option value="exame">Exames</option>
              <option value="cirurgia">Mapa cirúrgico</option><option value="medicacao">Central de infusão</option>
            </Select>
          )}</Field>
          <Field rotulo="Situação" className="w-48">{(p) => (
            <Select {...p} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Todas</option>
              {STATUS_FILTRO.map((s) => <option key={s} value={s}>{statusDe(s).rotulo}</option>)}
            </Select>
          )}</Field>
          <Button type="submit" variant="secondary" carregando={q.isFetching}><RefreshCw aria-hidden />Atualizar</Button>
        </form>
      </Card>

      <section aria-label="Resumo do dia" className="mb-5 flex flex-wrap items-center gap-2">
        <p className="mr-2 text-sm text-ink-2">
          <span className="capitalize">{diaDaSemana(dia)}</span>, {diaBR(dia)} · <b className="tabular-nums">{lista.length}</b> agendamento(s)
        </p>
        {Object.entries(contagem).map(([s, n]) => (
          <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(status === s ? '' : s)}
            className={cn('rounded-full outline-offset-2', status === s && 'ring-2 ring-[var(--focus)]')}
            aria-label={`${statusDe(s).rotulo}: ${n}. Filtrar por esta situação`}>
            <span className="inline-flex items-center gap-1.5"><StatusBadge status={s} /><b className="text-sm tabular-nums">{n}</b></span>
          </button>
        ))}
      </section>

      {q.isPending ? <div className="space-y-3"><Skeleton className="h-8 w-60" /><Skeleton className="h-40" /></div> : null}
      {q.isError ? <Alerta>{q.error.message}</Alerta> : null}
      {q.isSuccess && !grupos.length ? (
        <Vazio icone={<ClipboardList />} titulo="Nenhum agendamento para estes filtros" texto="Troque o dia, o tipo ou a situação." />
      ) : null}
      <div className="space-y-8">
        {grupos.map(([t, itens]) => (
          <section key={t} aria-labelledby={`grupo-${t}`}>
            <h2 id={`grupo-${t}`} className="mb-3 flex items-baseline gap-2 text-lg font-semibold">
              {ROTULO_TIPO[t] ?? t}<span className="text-sm font-normal text-ink-3 tabular-nums">{itens.length}</span>
            </h2>
            <DataTable rotulo={ROTULO_TIPO[t] ?? t} colunas={colunas} dados={itens} />
          </section>
        ))}
      </div>

      <DetalheAgendamento id={detalhe} aoFechar={() => setDetalhe(null)} />
      <FormularioAcao tipo={form?.tipo ?? null} item={form?.item ?? null} aoFechar={() => { setForm(null); acao.reset(); }}
        enviando={acao.isPending} erro={acao.isError ? acao.error.message : undefined}
        aoEnviar={(campos) => form && acao.mutate({ acao: form.tipo, item: form.item, campos })} />
    </div>
  );
}
