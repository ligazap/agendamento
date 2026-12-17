import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Clock, Megaphone, RefreshCw, Stethoscope, Ticket, Timer, UserX, Users } from 'lucide-react';
import { buscarCatalogo } from '@/api/agendamento';
import {
  buscarFila, cancelarSenha, chamar, chamarProximo, definirPrioridade, iniciarAtendimento, marcarAusente, registrarChegada, voltarAFila, type Senha,
} from '@/api/fila';
import { useMe } from '@/app/sessao';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Field, Select } from '@/components/ui/field';
import { StatusBadge } from '@/components/ui/badge';
import { CardNumero } from '@/components/ui/numero';
import { CabecalhoPagina, Vazio } from '@/components/ui/pagina';
import { Skeleton } from '@/components/ui/skeleton';
import { useAviso } from '@/components/ui/toast';
import { diaBR, horaDe } from '@/lib/datas';
import { statusDe } from '@/lib/status';
import { acoesDaSenha, MOTIVO_CURTO, podeChamar, podeRecepcao, ROTULO_ACAO_SENHA, type AcaoSenha } from './acoes';
import { FormularioFilaDialogo, type FormularioFila } from './dialogos';
import { PaineisTv } from './paineis';

/** A lista se atualiza sozinha enquanto a tela está aberta (a TV e a outra recepção mudam a fila). */
const ATUALIZA_MS = 15_000;

/**
 * Fila de chegada e chamada (aba "Painel de chamada" do front atual, ADR-099): as senhas do dia por sala, com o resumo
 * da espera, chamar o próximo, rechamar, iniciar o atendimento, ausência, prioridade e cancelamento. Toda a equipe vê;
 * as ações seguem as permissões da API.
 */
export function PaginaFila() {
  const me = useMe();
  const tz = me.fuso_horario;
  const cliente = useQueryClient();
  const avisar = useAviso();
  const [sala, setSala] = useState('');
  const [form, setForm] = useState<{ tipo: FormularioFila; senha: Senha | null } | null>(null);

  const catalogo = useQuery({ queryKey: ['catalogo'], queryFn: buscarCatalogo, staleTime: 5 * 60_000 });
  const salas = useMemo(() => catalogo.data?.salas ?? [], [catalogo.data]);
  const q = useQuery({ queryKey: ['fila', sala], queryFn: () => buscarFila(sala || undefined), refetchInterval: ATUALIZA_MS });
  const senhas = useMemo(() => q.data?.senhas ?? [], [q.data]);
  const r = q.data?.resumo;

  const acao = useMutation({
    mutationFn: async ({ acao, senha, campos = {} }: { acao: AcaoSenha | 'chegada' | 'proximo'; senha?: Senha; campos?: Record<string, string> }): Promise<string> => {
      switch (acao) {
        case 'chegada': { const s = await registrarChegada({ protocolo: campos.protocolo, prioridade: campos.prioridade || undefined }); return `Senha ${s.senha} · ${s.sala.nome}`; }
        case 'proximo': { const s = await chamarProximo(sala); return `${s.senha} · ${s.paciente.nome} chamada para ${s.chamada?.sala}`; }
        case 'chamar':
        case 'rechamar': { const s = await chamar(senha!.id, sala || undefined); return `${s.senha} chamada para ${s.chamada?.sala}`; }
        case 'iniciar': await iniciarAtendimento(senha!.id); return `${senha!.senha}: atendimento iniciado`;
        case 'ausente': await marcarAusente(senha!.id); return `${senha!.senha} marcada como ausente`;
        case 'voltar': await voltarAFila(senha!.id); return `${senha!.senha} voltou à fila`;
        case 'prioridade': await definirPrioridade(senha!.id, campos.prioridade); return `${senha!.senha}: prioridade registrada`;
        case 'cancelar': await cancelarSenha(senha!.id, campos.motivo); return `Senha ${senha!.senha} cancelada`;
      }
    },
    onSuccess: (msg) => {
      avisar(msg, { tipo: 'ok' });
      setForm(null);
      void cliente.invalidateQueries({ queryKey: ['fila'] });
      // Iniciar o atendimento e a chegada mudam a agenda do dia.
      void cliente.invalidateQueries({ queryKey: ['agenda-lista'] });
      void cliente.invalidateQueries({ queryKey: ['agenda-dia'] });
    },
    onError: (e, v) => { if (!['chegada', 'prioridade', 'cancelar'].includes(v.acao)) avisar(e.message, { tipo: 'erro' }); },
  });

  const executar = (a: AcaoSenha, s: Senha) => {
    acao.reset();
    if (a === 'prioridade' || a === 'cancelar') setForm({ tipo: a, senha: s });
    else acao.mutate({ acao: a, senha: s });
  };

  const colunas = useMemo<ColumnDef<Senha, unknown>[]>(() => [
    {
      id: 'senha', header: 'Senha', accessorFn: (s) => s.senha, meta: { className: 'w-32' },
      cell: ({ row: { original: s } }) => (
        <div>
          <span className="font-mono text-xl font-[680] tracking-tight text-ink">{s.senha}</span>
          {s.motivo_prioridade ? <span className="block text-xs font-medium text-[var(--st-urgente)]">prioridade: {MOTIVO_CURTO[s.motivo_prioridade]}</span> : null}
          {s.chegada_por === 'portal' ? <span className="block text-xs text-ink-3">chegou pelo portal</span> : null}
        </div>
      ),
    },
    {
      id: 'paciente', header: 'Paciente', accessorFn: (s) => s.paciente.nome,
      cell: ({ row: { original: s } }) => (
        <div className="min-w-44"><span className="font-medium">{s.paciente.nome}</span>
          <span className="block text-xs text-ink-3">{s.paciente.prontuario} · {s.agendamento.protocolo} · marcado {horaDe(s.agendamento.inicio, tz)}</span></div>
      ),
    },
    {
      id: 'sala', header: 'Sala', accessorFn: (s) => s.chamada?.sala ?? s.sala.nome, meta: { filtro: true },
      cell: ({ row: { original: s } }) => (
        <div>{s.chamada?.sala ?? s.sala.nome}<span className="block text-xs text-ink-3">{s.agendamento.procedimento}</span></div>
      ),
    },
    {
      id: 'situacao', header: 'Situação', accessorFn: (s) => statusDe(s.situacao).rotulo, meta: { filtro: true },
      cell: ({ row: { original: s } }) => (
        <div className="space-y-1"><StatusBadge status={s.situacao} />
          <span className="block text-xs text-ink-3">
            chegou {horaDe(s.chegada_em, tz)}{s.espera_min != null ? ` · espera ${s.espera_min} min` : ''}{s.chamada ? ` · chamado ${s.chamada.vezes}x` : ''}
          </span>
        </div>
      ),
    },
    {
      id: 'acoes', header: () => <span className="sr-only">Ações</span>, enableSorting: false,
      cell: ({ row: { original: s } }) => (
        <div className="flex min-w-max flex-wrap justify-end gap-1.5">
          {acoesDaSenha(s, me.papel).map((x) => (
            <Button key={x} size="sm"
              variant={x === 'chamar' || x === 'rechamar' ? 'primary' : x === 'iniciar' ? 'soft' : x === 'cancelar' || x === 'ausente' ? 'secondary' : 'ghost'}
              carregando={acao.isPending && acao.variables?.senha?.id === s.id && acao.variables.acao === x}
              onClick={() => executar(x, s)} aria-label={`${ROTULO_ACAO_SENHA[x]}: senha ${s.senha}, ${s.paciente.nome}`}>
              {x === 'chamar' || x === 'rechamar' ? <Megaphone aria-hidden /> : null}{ROTULO_ACAO_SENHA[x]}
            </Button>
          ))}
        </div>
      ),
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- executar só muda junto com acao
  ], [tz, me.papel, acao.isPending, acao.variables]);

  const min = (v: number | null | undefined) => (v == null ? 'sem chamadas ainda' : 'minutos');

  return (
    <div>
      <CabecalhoPagina titulo="Fila e chamada" trilha="Atendimento"
        descricao={`As senhas de hoje${q.data ? ` (${diaBR(q.data.dia)})` : ''}, por sala. A lista se atualiza sozinha.`}
        acoes={podeRecepcao(me.papel) ? (
          <Button size="sm" onClick={() => { acao.reset(); setForm({ tipo: 'chegada', senha: null }); }}><Ticket aria-hidden />Registrar chegada</Button>
        ) : undefined} />

      <Card className="mb-5 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field rotulo="Sala" className="w-64" dica={podeChamar(me.papel) && !sala ? 'Escolha a sala para chamar o próximo.' : undefined}>
            {(p) => (
              <Select {...p} value={sala} onChange={(e) => setSala(e.target.value)}>
                <option value="">Todas as salas</option>
                {salas.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
              </Select>
            )}
          </Field>
          {podeChamar(me.papel) ? (
            <Button disabled={!sala} carregando={acao.isPending && acao.variables?.acao === 'proximo'}
              onClick={() => { acao.reset(); acao.mutate({ acao: 'proximo' }); }}>
              <Megaphone aria-hidden />Chamar o próximo
            </Button>
          ) : null}
          <Button variant="secondary" carregando={q.isFetching && !q.isPending} onClick={() => void q.refetch()}><RefreshCw aria-hidden />Atualizar</Button>
        </div>
      </Card>

      <section aria-label="Resumo da fila" className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <CardNumero rotulo="Aguardando" valor={r?.aguardando ?? 0} tom="aguardando" icone={<Clock />} />
        <CardNumero rotulo="Chamados" valor={r?.chamados ?? 0} tom="urgente" icone={<Megaphone />} />
        <CardNumero rotulo="Em atendimento" valor={r?.em_atendimento ?? 0} tom="atendimento" icone={<Stethoscope />} />
        <CardNumero rotulo="Ausentes" valor={r?.ausentes ?? 0} tom="falta" icone={<UserX />} />
        <CardNumero rotulo="Espera média" valor={r?.espera_media_min ?? 0} detalhe={min(r?.espera_media_min)} tom="neutro" icone={<Timer />} />
        <CardNumero rotulo="Maior espera" valor={r?.espera_maxima_min ?? 0} detalhe={min(r?.espera_maxima_min)} tom="neutro" icone={<Timer />} />
      </section>

      {q.isPending ? <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div>
        : q.isError ? <p role="alert" className="text-sm font-medium text-danger">{q.error.message}</p>
        : senhas.length ? (
          <DataTable rotulo="Senhas de hoje" colunas={colunas} dados={senhas} />
        ) : (
          <Vazio icone={<Users />} titulo="Nenhuma senha hoje"
            texto={podeRecepcao(me.papel) ? 'Quando o paciente chegar, use "Registrar chegada" ou a ação Chegada da agenda do dia.' : 'As senhas aparecem aqui quando a recepção registra a chegada.'} />
        )}

      {me.papel === 'admin' ? <PaineisTv salas={salas} /> : null}

      <FormularioFilaDialogo tipo={form?.tipo ?? null} senha={form?.senha ?? null}
        carregando={acao.isPending} erro={acao.isError && form ? acao.error.message : null}
        aoFechar={() => setForm(null)}
        aoEnviar={(campos) => form && acao.mutate({ acao: form.tipo, senha: form.senha ?? undefined, campos })} />
    </div>
  );
}
