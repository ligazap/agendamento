import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { CalendarPlus, History, Pencil, Search, UserPlus, Users } from 'lucide-react';
import { procurarPacientes, type PacienteCadastro } from '@/api/pacientes';
import { useMe } from '@/app/sessao';
import { pode } from '@/app/papeis';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Field, Input } from '@/components/ui/field';
import { CabecalhoPagina, Vazio } from '@/components/ui/pagina';
import { Skeleton } from '@/components/ui/skeleton';
import { useAviso } from '@/components/ui/toast';
import { cpfFormatado, diaBR, hojeEm, telefoneFormatado } from '@/lib/datas';
import { HistoricoPaciente } from '@/features/agendamento/paciente';
import { FormularioPaciente } from './formulario';

/** Convênio, plano e carteirinha numa linha só; carteirinha vencida aparece em destaque. */
function Convenio({ p, hoje }: { p: PacienteCadastro; hoje: string }) {
  if (!p.convenio) return <span className="text-ink-3">Particular</span>;
  const vencida = !!p.carteirinha_validade && p.carteirinha_validade < hoje;
  return (
    <div>
      {[p.convenio, p.plano].filter(Boolean).join(' · ')}
      {p.carteirinha_validade ? (
        <span className={vencida ? 'block text-xs font-medium text-[var(--st-urgente)]' : 'block text-xs text-ink-3'}>
          {vencida ? 'Carteirinha vencida em ' : 'Carteirinha até '}{diaBR(p.carteirinha_validade)}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Pacientes (aba "Pacientes" do front atual): busca por CPF, nome, telefone ou prontuário; a recepção cadastra, edita e
 * leva o paciente para o agendamento. Toda a equipe pode buscar e ver o histórico (GET /patients é da equipe toda).
 */
export function PaginaPacientes() {
  const me = useMe();
  const tz = me.fuso_horario;
  const hoje = hojeEm(tz);
  const navegar = useNavigate();
  const avisar = useAviso();
  const recepcao = pode(me.papel, ['recepcao']);
  const [texto, setTexto] = useState('');
  const [termo, setTermo] = useState('');
  const [erroTermo, setErroTermo] = useState<string | null>(null);
  const [form, setForm] = useState<{ paciente: PacienteCadastro | null } | null>(null);
  const [historico, setHistorico] = useState<PacienteCadastro | null>(null);

  const q = useQuery({ queryKey: ['pacientes', termo], queryFn: () => procurarPacientes(termo), enabled: termo.length >= 2 });
  const lista = q.data?.pacientes ?? [];

  const buscar = (ev: FormEvent) => {
    ev.preventDefault();
    const t = texto.trim();
    if (t.length < 2) { setErroTermo('Digite ao menos 2 caracteres.'); return; }
    setErroTermo(null);
    if (t === termo) void q.refetch(); else setTermo(t);
  };

  const colunas = useMemo<ColumnDef<PacienteCadastro, unknown>[]>(() => [
    {
      id: 'paciente', header: 'Paciente', accessorFn: (p) => p.nome,
      cell: ({ row: { original: p } }) => (
        <div className="min-w-44"><span className="font-medium text-ink">{p.nome}</span><span className="block text-xs text-ink-3">{p.prontuario}</span></div>
      ),
    },
    { id: 'cpf', header: 'CPF', accessorFn: (p) => p.cpf, enableSorting: false, cell: ({ row: { original: p } }) => <span className="tabular whitespace-nowrap">{cpfFormatado(p.cpf) || '—'}</span> },
    { id: 'nascimento', header: 'Nascimento', accessorFn: (p) => p.data_nascimento, cell: ({ row: { original: p } }) => <span className="tabular">{diaBR(p.data_nascimento ?? '') || '—'}</span> },
    { id: 'telefone', header: 'WhatsApp', accessorFn: (p) => p.telefone, enableSorting: false, cell: ({ row: { original: p } }) => <span className="tabular whitespace-nowrap">{telefoneFormatado(p.telefone) || '—'}</span> },
    { id: 'convenio', header: 'Convênio', accessorFn: (p) => p.convenio ?? 'Particular', meta: { filtro: true }, cell: ({ row: { original: p } }) => <Convenio p={p} hoje={hoje} /> },
    {
      id: 'acoes', header: () => <span className="sr-only">Ações</span>, enableSorting: false,
      cell: ({ row: { original: p } }) => (
        <div className="flex min-w-max flex-wrap justify-end gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => setHistorico(p)} aria-label={`Histórico de ${p.nome}`}><History aria-hidden />Histórico</Button>
          {recepcao ? <>
            <Button size="sm" variant="secondary" onClick={() => setForm({ paciente: p })} aria-label={`Editar ${p.nome}`}><Pencil aria-hidden />Editar</Button>
            <Button size="sm" variant="soft" onClick={() => void navegar('/agendamento', { state: { paciente: p } })} aria-label={`Agendar para ${p.nome}`}>
              <CalendarPlus aria-hidden />Agendar
            </Button>
          </> : null}
        </div>
      ),
    },
  ], [hoje, recepcao, navegar]);

  return (
    <div>
      <CabecalhoPagina titulo="Pacientes" trilha="Atendimento"
        descricao={recepcao ? 'Busque, cadastre e atualize pacientes. Daqui você já leva o paciente para o agendamento.' : 'Busque pacientes e veja o histórico de agendamentos.'}
        acoes={recepcao ? <Button size="sm" onClick={() => setForm({ paciente: null })}><UserPlus aria-hidden />Novo paciente</Button> : undefined} />

      <Card className="mb-5 p-4">
        <form className="flex flex-wrap items-end gap-3" role="search" aria-label="Buscar paciente" onSubmit={buscar}>
          <Field rotulo="Buscar" dica="CPF, nome, telefone com DDD ou prontuário." erro={erroTermo ?? undefined} className="min-w-64 flex-1">
            {(p) => <Input {...p} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="CPF, nome, telefone ou prontuário" autoComplete="off" autoFocus />}
          </Field>
          <Button type="submit" carregando={q.isFetching}><Search aria-hidden />Buscar</Button>
        </form>
      </Card>

      {!termo ? (
        <Vazio icone={<Users />} titulo="Encontre um paciente"
          texto={recepcao ? 'Digite o CPF, o nome, o telefone ou o prontuário. Se a pessoa ainda não tem cadastro, use "Novo paciente".' : 'Digite o CPF, o nome, o telefone ou o prontuário.'} />
      ) : q.isPending ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : q.isError ? (
        <p role="alert" className="text-sm font-medium text-danger">{q.error.message}</p>
      ) : (
        <section aria-label="Resultado da busca">
          <p className="mb-2 text-sm text-ink-3" aria-live="polite">
            {lista.length === 30 ? 'Mostrando os 30 primeiros. Refine a busca para achar mais rápido.' : `${lista.length} paciente(s) encontrado(s)`}
          </p>
          <DataTable rotulo="Pacientes encontrados" colunas={colunas} dados={lista} ordemInicial={[{ id: 'paciente', desc: false }]}
            vazio={<span>Ninguém encontrado.{recepcao ? ' Confira o que digitou ou use "Novo paciente".' : ''}</span>} />
        </section>
      )}

      <FormularioPaciente aberto={!!form} paciente={form?.paciente ?? null} aoFechar={() => setForm(null)}
        aoSalvar={(p) => {
          avisar(form?.paciente ? 'Cadastro atualizado' : `Paciente cadastrado: ${p.prontuario}`, { tipo: 'ok' });
          setForm(null);
          if (!form?.paciente) { setTexto(p.prontuario); setTermo(p.prontuario); }
        }} />
      {historico ? (
        <HistoricoPaciente paciente={historico} tz={tz} aberto={!!historico} aoMudar={(v) => { if (!v) setHistorico(null); }} />
      ) : null}
    </div>
  );
}
