import { useEffect, useState, type KeyboardEvent, type Ref } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeftRight, CircleCheck, Search, UserPlus, UserRound, UserX, X } from 'lucide-react';
import { buscarHistorico, buscarPacientes, type Historico, type Paciente } from '@/api/agendamento';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Modal } from '@/components/ui/dialog';
import { DataTable } from '@/components/ui/data-table';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { statusDe } from '@/lib/status';
import { cpfValido, pareceCpf, soDigitos } from '@/lib/cpf';
import { andar, cpfFormatado, diaBR, diaDe, quando, sexo, telefoneFormatado } from '@/lib/datas';
import { FormularioPaciente } from '@/features/pacientes/formulario';
import { TTL } from './cache';

/** Devolve o valor só depois de `ms` sem mudar; até lá (e quando ele muda de novo), devolve `vazio`. */
function useAtrasado<T>(valor: T, ms: number, vazio: T): T {
  const [v, setV] = useState(vazio);
  useEffect(() => {
    if (valor === vazio) return;
    const t = setTimeout(() => setV(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms, vazio]);
  return v === valor ? valor : vazio;
}

const resumoDe = (p: Paciente) => [
  p.nome, p.prontuario, telefoneFormatado(p.telefone),
  p.convenio ? [p.convenio, p.plano].filter(Boolean).join(' · ') : 'Particular',
].filter(Boolean).join(' · ');

/**
 * Paciente em uma linha (Opção 2). Sem paciente: CPF, nome ou telefone. Um CPF válido completo busca sozinho
 * (espera 250 ms; a requisição anterior é cancelada pelo signal do TanStack Query e o resultado fica 5 min em cache);
 * nome e telefone buscam com Enter. Com paciente: CPF com check verde, resumo ao lado e "Trocar paciente".
 */
export function BarraPaciente({ paciente, aoEscolher, aoTrocar, termo, aoMudarTermo, lista, aoMudarLista, campoRef }: {
  paciente: Paciente | null;
  aoEscolher: (p: Paciente) => void;
  aoTrocar: () => void;
  termo: string;
  aoMudarTermo: (t: string) => void;
  lista: Paciente[] | null;
  aoMudarLista: (l: Paciente[] | null) => void;
  campoRef?: Ref<HTMLInputElement>;
}) {
  const [buscando, setBuscando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [cadastrando, setCadastrando] = useState(false);

  const digitos = soDigitos(termo);
  const cpfPronto = !paciente && pareceCpf(termo) && cpfValido(digitos) ? digitos : '';
  const cpf = useAtrasado(cpfPronto, 250, '');
  const qCpf = useQuery({
    queryKey: ['paciente-cpf', cpf],
    queryFn: ({ signal }) => buscarPacientes(cpf, signal),
    enabled: !!cpf,
    staleTime: TTL.paciente,
    gcTime: 2 * TTL.paciente,
    retry: false,
  });

  const escolher = (p: Paciente) => { aoEscolher(p); aoMudarLista(null); aoMudarTermo(''); setErro(null); };
  // Resultado do CPF: um paciente já entra; vários (CPF igual a um telefone, por exemplo) vão para a lista.
  const dados = qCpf.data;
  useEffect(() => {
    if (!dados || !cpf || soDigitos(termo) !== cpf) return;
    if (dados.pacientes.length === 1) { aoEscolher(dados.pacientes[0]!); aoMudarLista(null); aoMudarTermo(''); }
    else if (dados.pacientes.length > 1) aoMudarLista(dados.pacientes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dados, cpf]);

  const procurar = async () => {
    const t = termo.trim();
    if (t.length < 2 || cpfPronto) return;
    setBuscando(true); setErro(null);
    try {
      const { pacientes } = await buscarPacientes(t);
      if (pacientes.length === 1) escolher(pacientes[0]!);
      else aoMudarLista(pacientes);
    } catch (e) { setErro((e as Error).message); }
    finally { setBuscando(false); }
  };
  const tecla = (ev: KeyboardEvent<HTMLInputElement>) => { if (ev.key === 'Enter') { ev.preventDefault(); void procurar(); } };

  const naoAchouCpf = !!cpf && cpf === cpfPronto && qCpf.isSuccess && qCpf.data.pacientes.length === 0;
  const cpfInvalido = !paciente && pareceCpf(termo) && !cpfValido(digitos);
  const procurando = buscando || (!!cpfPronto && (cpf !== cpfPronto || qCpf.isFetching));
  const limpar = () => { aoMudarTermo(''); aoMudarLista(null); setErro(null); };

  if (paciente) {
    const resumo = resumoDe(paciente);
    return (
      <div className="grid gap-2 lg:grid-cols-[minmax(240px,1fr)_minmax(0,1.4fr)_auto] lg:items-end">
        <Field rotulo="Paciente (CPF, nome ou telefone)">
          {(p) => (
            <div className="relative">
              <Input {...p} ref={campoRef} readOnly value={paciente.cpf ? cpfFormatado(paciente.cpf) : paciente.nome} aria-describedby="resumo-paciente"
                className="pr-10 tabular" />
              <CircleCheck className="pointer-events-none absolute right-3 top-1/2 size-[18px] -translate-y-1/2 text-[var(--st-confirmado)]" aria-label="Paciente localizado" />
            </div>
          )}
        </Field>
        <p id="resumo-paciente" title={resumo}
          className="flex h-control min-w-0 items-center gap-2 rounded-md border border-line bg-surface-2 px-3 text-sm text-ink-2">
          <UserRound className="size-4 shrink-0 text-brand" aria-hidden />
          <span className="truncate"><span className="font-semibold text-ink">{paciente.nome}</span>{resumo.slice(paciente.nome.length)}</span>
          {paciente.carteirinha_validade ? <span className="ml-auto hidden shrink-0 text-xs text-ink-3 xl:inline">Carteirinha até {diaBR(paciente.carteirinha_validade)}</span> : null}
        </p>
        <Button type="button" variant="secondary" onClick={aoTrocar}><ArrowLeftRight aria-hidden />Trocar paciente</Button>
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      <Field rotulo="Paciente (CPF, nome ou telefone)" erro={erro ?? (cpfInvalido ? 'CPF inválido: confira os dígitos.' : undefined)}
        dica="O CPF completo busca sozinho; nome ou telefone, aperte Enter. Sem paciente, a busca não confere convênio nem conflitos.">
        {(p) => (
          <div className="relative">
            <Input {...p} ref={campoRef} value={termo} onChange={(e) => { aoMudarTermo(e.target.value); if (lista) aoMudarLista(null); }} onKeyDown={tecla}
              placeholder="000.000.000-00, nome ou telefone" autoComplete="off" className="pr-11" />
            <button type="button" onClick={() => void procurar()} aria-label="Procurar paciente"
              className="absolute right-1 top-1/2 grid size-[calc(var(--control-h)-8px)] -translate-y-1/2 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink">
              {procurando ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Search className="size-4" />}
            </button>
          </div>
        )}
      </Field>
      <p role="status" className="sr-only">{procurando ? 'Procurando o paciente…' : naoAchouCpf ? 'CPF não encontrado' : ''}</p>
      {naoAchouCpf ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--st-aguardando)]/30 bg-[var(--st-aguardando-bg)] px-3 py-2 text-sm text-ink">
          <UserX className="size-4 text-[var(--st-aguardando)]" aria-hidden />
          <span className="flex-1">Nenhum paciente com o CPF <span className="tabular font-semibold">{cpfFormatado(cpf)}</span>.</span>
          <Button type="button" size="sm" onClick={() => setCadastrando(true)}><UserPlus aria-hidden />Cadastrar paciente</Button>
          <Button type="button" size="sm" variant="ghost" onClick={limpar}><X aria-hidden />Limpar</Button>
        </div>
      ) : null}
      {qCpf.isError && cpf === cpfPronto ? <p role="alert" className="text-xs font-medium text-danger">{(qCpf.error as Error).message}</p> : null}
      {lista ? (
        <div className="grid gap-1.5 rounded-md border border-line bg-surface p-2" role="list" aria-label="Pacientes encontrados">
          {lista.map((p) => (
            <button key={p.id} type="button" role="listitem" onClick={() => escolher(p)}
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
      <FormularioPaciente aberto={cadastrando} paciente={null} inicial={naoAchouCpf ? { cpf: cpfFormatado(cpf) } : undefined}
        aoFechar={() => setCadastrando(false)} aoSalvar={(p) => { setCadastrando(false); escolher(p); }} />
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
