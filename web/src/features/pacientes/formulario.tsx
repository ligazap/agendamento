import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { buscarCatalogo } from '@/api/agendamento';
import { atualizarPaciente, cadastrarPaciente, errosPorCampo, type DadosPaciente, type PacienteCadastro } from '@/api/pacientes';
import { Modal } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { cpfFormatado, telefoneFormatado } from '@/lib/datas';

const VAZIO: DadosPaciente = {
  nome: '', cpf: '', data_nascimento: '', telefone: '', email: '', prontuario: '',
  convenio_id: '', plano_id: '', carteirinha: '', carteirinha_validade: '', cns: '',
  nome_social: '', acomodacao: '',
};

const dadosDe = (p: PacienteCadastro | null): DadosPaciente => (p ? {
  nome: p.nome, cpf: cpfFormatado(p.cpf), data_nascimento: p.data_nascimento ?? '', telefone: telefoneFormatado(p.telefone),
  email: p.email ?? '', prontuario: p.prontuario, convenio_id: p.convenio_id ?? '', plano_id: p.plano_id ?? '',
  carteirinha: p.carteirinha ?? '', carteirinha_validade: p.carteirinha_validade ?? '', cns: p.cns ?? '',
  nome_social: p.nome_social ?? '', acomodacao: p.acomodacao ?? '',
} : VAZIO);

/**
 * Cadastro e edição de paciente (os mesmos campos do front atual). A API confere CPF, telefone, CNS, convênio e plano;
 * os erros voltam presos a cada campo. Fica aberto até salvar ou fechar.
 */
export function FormularioPaciente(props: Props & { aberto: boolean }) {
  // Montado só enquanto aberto: cada abertura começa com os dados do paciente escolhido.
  return props.aberto ? <Formulario key={props.paciente?.id ?? 'novo'} {...props} /> : null;
}

interface Props {
  /** null = novo paciente */
  paciente: PacienteCadastro | null;
  aoFechar: () => void;
  aoSalvar: (p: PacienteCadastro) => void;
  /** Campos já preenchidos num cadastro novo (ex.: o CPF que não foi encontrado). */
  inicial?: Partial<DadosPaciente>;
}

function Formulario({ paciente, aoFechar, aoSalvar, inicial }: Props) {
  const cliente = useQueryClient();
  const catalogo = useQuery({ queryKey: ['catalogo'], queryFn: buscarCatalogo, staleTime: 5 * 60_000 });
  const [d, setD] = useState<DadosPaciente>(() => (paciente ? dadosDe(paciente) : { ...VAZIO, ...inicial }));

  const salvar = useMutation({
    mutationFn: (dados: DadosPaciente) => {
      const limpos = Object.fromEntries(Object.entries(dados).map(([k, v]) => [k, v.trim()])) as unknown as DadosPaciente;
      return paciente ? atualizarPaciente(paciente.id, limpos) : cadastrarPaciente(limpos);
    },
    onSuccess: (p) => {
      void cliente.invalidateQueries({ queryKey: ['pacientes'] });
      void cliente.invalidateQueries({ queryKey: ['historico', p.id] });
      aoSalvar(p);
    },
  });
  const erros = salvar.isError ? errosPorCampo(salvar.error) : {};
  const erroGeral = salvar.isError && !Object.keys(erros).length ? salvar.error.message : null;

  const convenios = (catalogo.data?.convenios ?? []).filter((c) => c.tipo !== 'particular');
  const planos = convenios.find((c) => c.id === d.convenio_id)?.planos ?? [];
  const muda = (k: keyof DadosPaciente) => (e: { target: { value: string } }) => setD((x) => ({ ...x, [k]: e.target.value }));

  const enviar = (ev: FormEvent) => { ev.preventDefault(); salvar.mutate(d); };
  const fechar = (v: boolean) => { if (!v) { salvar.reset(); aoFechar(); } };

  return (
    <Modal aberto aoMudar={fechar} largura="lg"
      titulo={paciente ? 'Editar paciente' : 'Novo paciente'}
      descricao={paciente ? `Prontuário ${paciente.prontuario}` : 'Os campos com * são obrigatórios.'}
      rodape={<>
        <Button type="button" variant="secondary" onClick={() => fechar(false)}>Cancelar</Button>
        <Button type="submit" form="formPaciente" carregando={salvar.isPending}>{paciente ? 'Salvar alterações' : 'Cadastrar paciente'}</Button>
      </>}>
      <form id="formPaciente" onSubmit={enviar} noValidate className="grid gap-4 sm:grid-cols-2" aria-label={paciente ? 'Editar paciente' : 'Novo paciente'}>
        <Field rotulo="Nome completo" obrigatorio erro={erros.nome} className="sm:col-span-2">
          {(p) => <Input {...p} value={d.nome} onChange={muda('nome')} autoComplete="off" />}
        </Field>
        <Field rotulo="Nome social" erro={erros.nome_social} dica="Como o paciente prefere ser chamado, se informar." className="sm:col-span-2">
          {(p) => <Input {...p} value={d.nome_social} onChange={muda('nome_social')} maxLength={120} autoComplete="off" />}
        </Field>
        <Field rotulo="CPF" obrigatorio erro={erros.cpf}>
          {(p) => <Input {...p} value={d.cpf} onChange={muda('cpf')} inputMode="numeric" placeholder="000.000.000-00" autoComplete="off" />}
        </Field>
        <Field rotulo="Nascimento" obrigatorio erro={erros.data_nascimento}>
          {(p) => <Input {...p} type="date" value={d.data_nascimento} onChange={muda('data_nascimento')} />}
        </Field>
        <Field rotulo="WhatsApp (com DDD)" obrigatorio erro={erros.telefone}>
          {(p) => <Input {...p} value={d.telefone} onChange={muda('telefone')} inputMode="tel" placeholder="(85) 90000-0000" autoComplete="off" />}
        </Field>
        <Field rotulo="E-mail" erro={erros.email}>
          {(p) => <Input {...p} type="email" value={d.email} onChange={muda('email')} autoComplete="off" />}
        </Field>
        <Field rotulo="Prontuário" erro={erros.prontuario} dica={paciente ? undefined : 'Em branco, o sistema gera o número.'} className="sm:col-span-2">
          {(p) => <Input {...p} value={d.prontuario} onChange={muda('prontuario')} autoComplete="off" />}
        </Field>
        <Field rotulo="Convênio" erro={erros.convenio_id}>
          {(p) => (
            <Select {...p} value={d.convenio_id} onChange={(e) => setD((x) => ({ ...x, convenio_id: e.target.value, plano_id: '' }))} disabled={catalogo.isPending}>
              <option value="">Particular / sem convênio</option>
              {convenios.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </Select>
          )}
        </Field>
        <Field rotulo="Plano" erro={erros.plano_id}>
          {(p) => (
            <Select {...p} value={d.plano_id} onChange={muda('plano_id')} disabled={!planos.length}>
              <option value="">{d.convenio_id ? 'Sem plano' : '—'}</option>
              {planos.map((pl) => <option key={pl.id} value={pl.id}>{pl.nome}</option>)}
            </Select>
          )}
        </Field>
        <Field rotulo="Carteirinha" erro={erros.carteirinha}>
          {(p) => <Input {...p} value={d.carteirinha} onChange={muda('carteirinha')} autoComplete="off" />}
        </Field>
        <Field rotulo="Validade da carteirinha" erro={erros.carteirinha_validade}>
          {(p) => <Input {...p} type="date" value={d.carteirinha_validade} onChange={muda('carteirinha_validade')} />}
        </Field>
        <Field rotulo="Acomodação" erro={erros.acomodacao}>
          {(p) => (
            <Select {...p} value={d.acomodacao} onChange={muda('acomodacao')}>
              <option value="">Não informada</option>
              <option value="enfermaria">Enfermaria</option>
              <option value="apartamento">Apartamento</option>
            </Select>
          )}
        </Field>
        <Field rotulo="CNS (Cartão Nacional de Saúde)" erro={erros.cns} dica="Obrigatório para faturar pelo SUS.">
          {(p) => <Input {...p} value={d.cns} onChange={muda('cns')} inputMode="numeric" maxLength={18} autoComplete="off" />}
        </Field>
        {erroGeral ? <p role="alert" className="text-sm font-medium text-danger sm:col-span-2">{erroGeral}</p> : null}
      </form>
    </Modal>
  );
}
