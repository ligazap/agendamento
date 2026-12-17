import { useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { History, Search, UserRound, UserPlus, X } from 'lucide-react';
import { buscarHistorico, buscarPacientes, type Historico, type Paciente } from '@/api/agendamento';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Modal } from '@/components/ui/dialog';
import { DataTable } from '@/components/ui/data-table';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { statusDe } from '@/lib/status';
import { andar, cpfFormatado, diaBR, diaDe, quando, sexo, telefoneFormatado } from '@/lib/datas';
import { FormularioPaciente } from '@/features/pacientes/formulario';

/** Campo Paciente: CPF, nome ou telefone e Enter. Um resultado já seleciona; vários mostram a lista. */
export function BuscaPaciente({ selecionado, aoEscolher, termo, aoMudarTermo, lista, aoMudarLista }: {
  selecionado: Paciente | null;
  aoEscolher: (p: Paciente | null) => void;
  termo: string;
  aoMudarTermo: (t: string) => void;
  lista: Paciente[] | null;
  aoMudarLista: (l: Paciente[] | null) => void;
}) {
  const [buscando, setBuscando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [cadastrando, setCadastrando] = useState(false);

  const procurar = async () => {
    const t = termo.trim();
    if (t.length < 2) return;
    setBuscando(true); setErro(null);
    try {
      const { pacientes } = await buscarPacientes(t);
      if (pacientes.length === 1) { aoEscolher(pacientes[0]); aoMudarLista(null); aoMudarTermo(''); }
      else aoMudarLista(pacientes);
    } catch (e) { setErro((e as Error).message); }
    finally { setBuscando(false); }
  };
  const tecla = (ev: KeyboardEvent<HTMLInputElement>) => { if (ev.key === 'Enter') { ev.preventDefault(); void procurar(); } };

  if (selecionado) return null;
  return (
    <div className="grid gap-2">
      <Field rotulo="Paciente" dica="CPF, nome ou telefone e Enter. Sem paciente, a busca não confere convênio nem conflitos." erro={erro ?? undefined}>
        {(p) => (
          <div className="relative">
            <Input {...p} value={termo} onChange={(e) => aoMudarTermo(e.target.value)} onKeyDown={tecla} placeholder="CPF, nome ou telefone" autoComplete="off" className="pr-11" />
            <button type="button" onClick={() => void procurar()} aria-label="Procurar paciente"
              className="absolute right-1 top-1/2 grid size-[calc(var(--control-h)-8px)] -translate-y-1/2 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink">
              {buscando ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Search className="size-4" />}
            </button>
          </div>
        )}
      </Field>
      {lista ? (
        <div className="grid gap-1.5 rounded-md border border-line bg-surface p-2" role="list" aria-label="Pacientes encontrados">
          {lista.map((p) => (
            <button key={p.id} type="button" role="listitem" onClick={() => { aoEscolher(p); aoMudarLista(null); aoMudarTermo(''); }}
              className="rounded-md px-3 py-2 text-left hover:bg-surface-2 focus-visible:bg-surface-2">
              <span className="font-semibold text-ink">{p.nome}</span> <span className="text-ink-3">· {p.prontuario}</span>
              <span className="block text-xs text-ink-3">CPF {cpfFormatado(p.cpf)} · {telefoneFormatado(p.telefone)} · {p.convenio ?? 'Particular'}</span>
            </button>
          ))}
          {lista.length === 0 ? <p className="px-3 py-2 text-sm text-ink-3">Ninguém encontrado.</p> : null}
          <Button type="button" variant="link" size="sm" className="justify-self-start" onClick={() => setCadastrando(true)}>
            <UserPlus aria-hidden />Cadastrar novo paciente
          </Button>
        </div>
      ) : null}
      <FormularioPaciente aberto={cadastrando} paciente={null} aoFechar={() => setCadastrando(false)}
        aoSalvar={(p) => { setCadastrando(false); aoEscolher(p); aoMudarLista(null); aoMudarTermo(''); }} />
    </div>
  );
}

/** Paciente escolhido: dados para conferir, histórico e troca. */
export function CartaoPaciente({ paciente, aoTrocar, aoVerHistorico }: { paciente: Paciente; aoTrocar: () => void; aoVerHistorico: () => void }) {
  const dados: [string, string][] = [
    ['Prontuário', paciente.prontuario],
    ['Nascimento', diaBR(paciente.data_nascimento ?? '')],
    ['CPF', cpfFormatado(paciente.cpf)],
    ['CNS', paciente.cns ?? ''],
    ['Telefone', telefoneFormatado(paciente.telefone)],
    ['Convênio', paciente.convenio ? [paciente.convenio, paciente.plano].filter(Boolean).join(' · ') : 'Particular'],
  ];
  return (
    <div className="grid gap-3 rounded-lg border border-brand/25 bg-brand-soft/40 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-10 place-items-center rounded-full bg-surface text-brand-strong"><UserRound className="size-5" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-ink">{paciente.nome}</p>
          {paciente.carteirinha_validade ? <p className="text-xs text-ink-3">Carteirinha até {diaBR(paciente.carteirinha_validade)}</p> : null}
        </div>
        <div className="flex gap-1">
          <Button type="button" variant="secondary" size="sm" onClick={aoVerHistorico}><History aria-hidden />Histórico</Button>
          <Button type="button" variant="ghost" size="sm" onClick={aoTrocar}><X aria-hidden />Trocar paciente</Button>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3 xl:grid-cols-6">
        {dados.map(([r, v]) => (
          <div key={r} className="min-w-0"><dt className="text-xs text-ink-3">{r}</dt><dd className="tabular truncate text-ink">{v || '—'}</dd></div>
        ))}
      </dl>
    </div>
  );
}

const TIPO: Record<string, string> = { consulta: 'Consulta', exame: 'Exame', cirurgia: 'Cirurgia', medicacao: 'Medicação' };
type LinhaHist = Historico['agendamentos'][number] & { quando: string; tipoTxt: string; statusTxt: string; local: string; prest: string; esp: string; por: string };

/** Histórico de agendamentos do paciente (ADR-223), com filtro TODOS por coluna e ordenação. */
export function HistoricoPaciente({ paciente, tz, aberto, aoMudar }: { paciente: Paciente; tz: string; aberto: boolean; aoMudar: (v: boolean) => void }) {
  const q = useQuery({ queryKey: ['historico', paciente.id], queryFn: () => buscarHistorico(paciente.id), enabled: aberto });
  const linhas: LinhaHist[] = (q.data?.agendamentos ?? []).map((a) => ({
    ...a, quando: a.inicio, tipoTxt: (TIPO[a.tipo] ?? a.tipo) + (a.encaixe ? ' (encaixe)' : ''), statusTxt: statusDe(a.status).rotulo,
    local: [a.sala, andar(a.andar)].filter(Boolean).join(' · '), prest: a.prestador?.nome ?? '—', esp: a.especialidade ?? '—', por: a.atualizado_por ?? '—',
  }));
  const colunas: ColumnDef<LinhaHist, unknown>[] = [
    { accessorKey: 'quando', header: 'Data', cell: (c) => <><span className="tabular">{quando(c.row.original.inicio, tz)}</span><span className="block text-xs text-ink-3">{c.row.original.protocolo}</span></> },
    { accessorKey: 'tipoTxt', header: 'Tipo', meta: { filtro: true } },
    { accessorKey: 'statusTxt', header: 'Status', meta: { filtro: true }, cell: (c) => <><StatusBadge status={c.row.original.status} />{c.row.original.motivo_cancelamento ? <span className="mt-1 block text-xs text-ink-3">{c.row.original.motivo_cancelamento}</span> : null}</> },
    { accessorKey: 'local', header: 'Sala / andar', meta: { filtro: true } },
    { accessorKey: 'esp', header: 'Especialidade', meta: { filtro: true } },
    { accessorKey: 'prest', header: 'Prestador', meta: { filtro: true } },
    { accessorKey: 'servico', header: 'Serviço', meta: { filtro: true } },
    { accessorKey: 'plano', header: 'Plano', meta: { filtro: true } },
    { accessorKey: 'por', header: 'Atualizado por', meta: { filtro: true } },
    { accessorKey: 'atualizado_em', header: 'Atualizado em', cell: (c) => <span className="tabular">{quando(c.row.original.atualizado_em, tz)}</span> },
  ];
  const pc = q.data?.paciente;
  return (
    <Modal aberto={aberto} aoMudar={aoMudar} largura="xl" titulo="Histórico de agendamentos" descricao={paciente.nome}>
      {pc ? (
        <dl className="mb-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
          {([['Prontuário', pc.prontuario], ['Sexo', sexo(pc.sexo)], ['Idade', pc.idade != null ? `${pc.idade} anos` : ''], ['Convênio', [pc.convenio ?? 'Particular', pc.plano].filter(Boolean).join(' · ')]] as const).map(([r, v]) => (
            <div key={r}><dt className="text-xs text-ink-3">{r}</dt><dd className="text-ink">{v || '—'}</dd></div>
          ))}
        </dl>
      ) : null}
      {q.isPending ? <div className="grid gap-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>
        : q.isError ? <p role="alert" className="text-sm text-[var(--st-urgente)]">{(q.error as Error).message}</p>
        : (
          <>
            <p className="mb-2 text-sm text-ink-3">
              {linhas.length} agendamento(s){q.data && q.data.total > linhas.length ? ` · mostrando os ${linhas.length} mais recentes de ${q.data.total}` : ''}
              {linhas[0] ? ` · último em ${diaBR(diaDe(linhas[0].inicio, tz))}` : ''}
            </p>
            <DataTable rotulo="Histórico de agendamentos do paciente" colunas={colunas} dados={linhas} ordemInicial={[{ id: 'quando', desc: true }]}
              vazio="Este paciente ainda não tem agendamentos." />
          </>
        )}
    </Modal>
  );
}
