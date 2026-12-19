import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '@/App';
import { ErroApi } from '@/api/cliente';
import { errosPorCampo, type PacienteCadastro } from '@/api/pacientes';

// Tudo fictício: nenhum paciente, convênio ou hospital real.
const me = (papel: string) => ({
  tenant_id: 't1', tenant: 'Hospital Exemplo', papel, tipo_acesso: 'usuario', nome: 'Pessoa Teste',
  email: 'teste@exemplo.test', troca_senha_obrigatoria: false, fuso_horario: 'America/Fortaleza',
});
const CONV = '33333333-3333-4333-8333-333333333333';
const PLANO_A = '44444444-4444-4444-8444-444444444444';
const PLANO_B = '55555555-5555-4555-8555-555555555555';
const CATALOGO = {
  procedimentos: [], protocolos_terapeuticos: [], profissionais: [],
  convenios: [
    { id: 'part', nome: 'Particular', tipo: 'particular', planos: [] },
    { id: CONV, nome: 'Convênio Exemplo', tipo: 'convenio', planos: [{ id: PLANO_A, nome: 'Plano Fictício A' }, { id: PLANO_B, nome: 'Plano Fictício B' }] },
  ],
};
const pac = (p: Partial<PacienteCadastro>): PacienteCadastro => ({
  id: 'p1', nome: 'Paciente Fictício Um', cpf: '00000000000', data_nascimento: '1990-05-20', telefone: '+5585900000001', email: null,
  prontuario: 'PR-000001', convenio_id: CONV, convenio: 'Convênio Exemplo', plano_id: PLANO_A, plano: 'Plano Fictício A',
  carteirinha: 'CART-1', carteirinha_validade: '2030-01-31', cns: null, ...p,
});
const LISTA = [
  pac({}),
  pac({ id: 'p2', nome: 'Paciente Fictício Dois', prontuario: 'PR-000002', telefone: '+5585900000002', convenio_id: null, convenio: null, plano_id: null, plano: null, carteirinha_validade: null }),
];
const NOVO = pac({ id: 'p9', nome: 'Paciente Fictício Novo', prontuario: 'PR-000009', convenio_id: null, convenio: null, plano_id: null, plano: null, carteirinha_validade: null });

type Resp = { status?: number; corpo: unknown };
let rotas: Record<string, (q: URLSearchParams, corpo: unknown) => Resp>;
const chamadas: { metodo: string; caminho: string; q: URLSearchParams; corpo?: unknown }[] = [];

function montar(papel: string, caminho = '/app/pacientes') {
  rotas = {
    'GET /me': () => ({ corpo: me(papel) }),
    'GET /catalog': () => ({ corpo: CATALOGO }),
    'GET /patients': (q) => ({ corpo: { pacientes: q.get('busca') === 'PR-000009' ? [NOVO] : q.get('busca') === 'fict' ? LISTA : [] } }),
    'GET /patients/p1/appointments': () => ({ corpo: {
      paciente: { id: 'p1', nome: 'Paciente Fictício Um', prontuario: 'PR-000001', cpf: null, cns: null, sexo: 'F', idade: 39, convenio: 'Convênio Exemplo', plano: null },
      total: 1,
      agendamentos: [{ id: 'a1', protocolo: 'AG-FICT-1', tipo: 'consulta', encaixe: false, status: 'realizado', inicio: '2030-02-10T13:00:00.000Z', fim: '2030-02-10T13:30:00.000Z',
        sala: 'Consultório 1', andar: null, especialidade: 'Clínica exemplo', prestador: { nome: 'Dra. Exemplo Um', conselho: null }, servico: 'Consulta exemplo',
        plano: 'Convênio Exemplo', status_financeiro: null, motivo_cancelamento: null, atualizado_por: 'Pessoa Teste', atualizado_em: '2030-02-10T14:00:00.000Z' }],
    } }),
    'POST /patients': (_q, corpo) => {
      const c = corpo as Record<string, string>;
      if (c.cpf === '111') return { status: 400, corpo: { erro: { codigo: 'VALIDACAO', mensagem: 'Dados inválidos', detalhes: [{ campo: 'cpf', mensagem: 'CPF inválido' }] } } };
      return { status: 201, corpo: NOVO };
    },
    'PATCH /patients/p1': (_q, corpo) => ({ corpo: { ...LISTA[0], ...(corpo as object) } }),
    'GET /holidays': () => ({ corpo: { feriados: [] } }),
    'GET /schedule-day': () => ({ corpo: { dia: '2030-03-04', prestadores: [] } }),
  };
  window.history.pushState({}, '', caminho);
  return render(<App />);
}

async function buscar(user: ReturnType<typeof userEvent.setup>, termo = 'fict') {
  const form = await screen.findByRole('search', { name: 'Buscar paciente' });
  await user.type(within(form).getByRole('textbox', { name: 'Buscar' }), termo);
  await user.click(within(form).getByRole('button', { name: 'Buscar' }));
  return screen.findByRole('table', { name: 'Pacientes encontrados' });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-03-04T12:00:00.000Z'));
  sessionStorage.clear();
  sessionStorage.setItem('ligasystemKey', 'lss_ficticio');
  chamadas.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = new URL(url, 'http://local');
    const caminho = u.pathname.replace('/api/v1', '');
    const metodo = init.method ?? 'GET';
    const corpo = init.body ? JSON.parse(String(init.body)) : undefined;
    chamadas.push({ metodo, caminho, q: u.searchParams, corpo });
    const r = rotas[`${metodo} ${caminho}`]?.(u.searchParams, corpo) ?? { status: 404, corpo: { erro: { codigo: 'NAO_ENCONTRADO', mensagem: 'Rota fictícia ausente' } } };
    return new Response(JSON.stringify(r.corpo), { status: r.status ?? 200 });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('erros do cadastro', () => {
  it('prende ao campo os erros de validação e de conflito', () => {
    expect(errosPorCampo(new ErroApi('Dados inválidos', 400, 'VALIDACAO', [{ campo: 'cns', mensagem: 'CNS inválido' }]))).toEqual({ cns: 'CNS inválido' });
    expect(errosPorCampo(new ErroApi('Já existe paciente com este CPF', 409, 'PACIENTE_JA_EXISTE'))).toEqual({ cpf: 'Já existe paciente com este CPF' });
    expect(errosPorCampo(new ErroApi('Falha', 500))).toEqual({});
  });
});

describe('tela Pacientes', () => {
  it('a recepção busca, vê a carteirinha vencida e tem cadastrar, editar e agendar', async () => {
    const user = userEvent.setup();
    montar('recepcao');
    const tabela = await buscar(user);
    expect(chamadas.find((c) => c.caminho === '/patients')?.q.get('busca')).toBe('fict');
    expect(within(tabela).getByText('Paciente Fictício Um')).toBeInTheDocument();
    expect(within(tabela).getAllByText('000.000.000-00')).toHaveLength(2);
    expect(within(tabela).getByText(/Carteirinha vencida em 31\/01\/2030/)).toBeInTheDocument();
    expect(within(tabela).getByText('Particular', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Novo paciente' })).toBeInTheDocument();
    expect(within(tabela).getByRole('button', { name: 'Editar Paciente Fictício Um' })).toBeInTheDocument();
    expect(within(tabela).getByRole('button', { name: 'Agendar para Paciente Fictício Dois' })).toBeInTheDocument();
  });

  it('a farmácia só busca e vê o histórico', async () => {
    const user = userEvent.setup();
    montar('farmacia');
    const tabela = await buscar(user);
    expect(screen.queryByRole('button', { name: 'Novo paciente' })).not.toBeInTheDocument();
    expect(within(tabela).queryByRole('button', { name: /Editar/ })).not.toBeInTheDocument();
    expect(within(tabela).queryByRole('button', { name: /Agendar/ })).not.toBeInTheDocument();
    // O histórico abre numa guia nova, com o paciente no endereço
    const abrir = vi.spyOn(window, 'open').mockReturnValue({ opener: window } as unknown as Window);
    await user.click(within(tabela).getByRole('button', { name: 'Histórico de Paciente Fictício Um' }));
    expect(abrir).toHaveBeenCalledWith('/app/pacientes/p1/historico-agendamentos', '_blank');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    abrir.mockRestore();
  });

  it('o histórico na guia própria: cabeçalho, paciente, filtros, total e detalhe', async () => {
    const user = userEvent.setup();
    const ag = (n: number, p: Record<string, unknown>) => ({
      id: `a${n}`, protocolo: `AG-FICT-${n}`, tipo: 'consulta', encaixe: false, status: 'agendado', inicio: `2030-02-1${n}T13:00:00.000Z`,
      sala: 'Consultório 1', andar: '2º', especialidade: 'Clínica exemplo', prestador: { nome: 'Dra. Exemplo Um', conselho: null }, servico: 'Consulta exemplo',
      plano: 'Convênio Exemplo · Plano Fictício A', status_financeiro: null, motivo_cancelamento: null, atualizado_por: 'Pessoa Teste',
      atualizado_em: `2030-02-1${n}T14:00:00.000Z`, ...p,
    });
    montar('farmacia', '/app/pacientes/p1/historico-agendamentos');
    rotas['GET /patients/p1/appointments'] = () => ({ corpo: {
      paciente: { id: 'p1', nome: 'Paciente Fictício Um', prontuario: 'PR-000001', cpf: '00000000000', cns: null, convenio: 'Convênio Exemplo', plano: 'Plano Fictício A' },
      total: 3,
      agendamentos: [
        ag(1, { status: 'cancelado', motivo_cancelamento: 'Pedido do paciente' }),
        ag(2, { tipo: 'cirurgia', status: 'realizado', servico: 'Cirurgia exemplo', atualizado_por: 'LigaZap' }),
        ag(3, { tipo: 'exame', status: 'faltou' }),
      ],
    } });
    rotas['GET /appointments/a1'] = () => ({ status: 404, corpo: { erro: { codigo: 'NAO_ENCONTRADO', mensagem: 'Fictício' } } });

    expect(await screen.findByRole('heading', { name: 'Histórico de agendamento' })).toBeInTheDocument();
    const trilha = screen.getByRole('navigation', { name: 'Trilha' });
    expect(trilha).toHaveTextContent('InícioDetalhes do pacienteHistórico de agendamento');
    expect(screen.getByRole('button', { name: 'Voltar' })).toBeInTheDocument();

    const id = await screen.findByRole('region', { name: 'Identificação do paciente' });
    for (const t of ['PR-000001', '000.000.000-00', 'Convênio Exemplo · Plano Fictício A', 'Paciente Fictício Um']) expect(await within(id).findByText(t)).toBeInTheDocument();
    for (const r of ['Acomodação', 'CNS', 'Nome social']) expect(within(id).getByText(r)).toBeInTheDocument();

    const tabela = await screen.findByRole('table', { name: 'Histórico de agendamentos do paciente' });
    const titulos = within(tabela).getAllByRole('columnheader').map((c) => c.textContent);
    expect(titulos.join('|')).toMatch(/^Data do agendamento.*\|Tipo de agendamento.*\|Status.*\|Unidade.*\|Especialidade.*\|Prestador.*\|Serviço.*\|Plano.*\|Atualizado por.*\|Data de atualização.*\|Ações$/);
    expect(tabela).not.toHaveTextContent(/Sala|andar|Consultório/);
    expect(screen.getByText(/Total de registros:/)).toHaveTextContent('Total de registros: 3');

    // Tipo como na referência e status em maiúsculas
    expect(within(tabela).getByRole('option', { name: 'Cirúrgico' })).toBeInTheDocument();
    expect(within(tabela).getByRole('option', { name: 'Ambulatorial' })).toBeInTheDocument();
    await user.selectOptions(within(tabela).getByLabelText('Filtrar status'), 'CANCELADO');
    expect(screen.getByText(/Total de registros:/)).toHaveTextContent('Total de registros: 1');
    await user.selectOptions(within(tabela).getByLabelText('Filtrar status'), '');

    // Dia de atualização
    await user.type(within(tabela).getByLabelText('Filtrar data de atualização'), '2030-02-12');
    expect(screen.getByText(/Total de registros:/)).toHaveTextContent('Total de registros: 1');
    expect(within(tabela).getAllByRole('row').at(-1)).toHaveTextContent('LigaZap');
    await user.clear(within(tabela).getByLabelText('Filtrar data de atualização'));

    // Ações: a observação aparece no botão e o detalhe abre
    const obs = within(tabela).getByRole('button', { name: /Observação: Pedido do paciente/ });
    await user.click(obs);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('cadastra um paciente, mostra o erro no campo e depois lista o novo cadastro', async () => {
    const user = userEvent.setup();
    montar('recepcao');
    await user.click(await screen.findByRole('button', { name: 'Novo paciente' }));
    const dlg = await screen.findByRole('dialog', { name: 'Novo paciente' });
    await user.type(within(dlg).getByLabelText(/Nome completo/), 'Paciente Fictício Novo');
    await user.type(within(dlg).getByLabelText(/^CPF/), '111');
    await user.type(within(dlg).getByLabelText(/^Nascimento/), '1990-05-20');
    await user.type(within(dlg).getByLabelText(/WhatsApp/), '85900000009');
    await user.click(within(dlg).getByRole('button', { name: 'Cadastrar paciente' }));
    expect(await within(dlg).findByText('CPF inválido')).toBeInTheDocument();
    expect(within(dlg).getByLabelText(/^CPF/)).toHaveAttribute('aria-invalid', 'true');

    await user.clear(within(dlg).getByLabelText(/^CPF/));
    await user.type(within(dlg).getByLabelText(/^CPF/), '00000000000');
    await user.click(within(dlg).getByRole('button', { name: 'Cadastrar paciente' }));
    expect(await screen.findByText('Paciente cadastrado: PR-000009')).toBeInTheDocument();
    const post = chamadas.filter((c) => c.metodo === 'POST' && c.caminho === '/patients').at(-1)!;
    expect(post.corpo).toMatchObject({ nome: 'Paciente Fictício Novo', cpf: '00000000000', data_nascimento: '1990-05-20', telefone: '85900000009', convenio_id: '', prontuario: '' });
    const tabela = await screen.findByRole('table', { name: 'Pacientes encontrados' });
    expect(await within(tabela).findByText('Paciente Fictício Novo')).toBeInTheDocument();
  });

  it('edita o convênio: trocar o convênio limpa o plano antigo', async () => {
    const user = userEvent.setup();
    montar('recepcao');
    const tabela = await buscar(user);
    await user.click(within(tabela).getByRole('button', { name: 'Editar Paciente Fictício Um' }));
    const dlg = await screen.findByRole('dialog', { name: 'Editar paciente' });
    expect(within(dlg).getByLabelText(/^CPF/)).toHaveValue('000.000.000-00');
    expect(within(dlg).getByLabelText(/^WhatsApp/)).toHaveValue('(85) 90000-0001');
    await within(dlg).findByRole('option', { name: 'Plano Fictício B' });
    expect(within(dlg).getByLabelText('Plano')).toHaveValue(PLANO_A);
    await user.selectOptions(within(dlg).getByLabelText('Convênio'), '');
    expect(within(dlg).getByLabelText('Plano')).toHaveValue('');
    expect(within(dlg).getByLabelText('Plano')).toBeDisabled();
    await user.type(within(dlg).getByLabelText('Nome social'), 'Nome Social Fictício');
    await user.selectOptions(within(dlg).getByLabelText('Acomodação'), 'apartamento');
    await user.click(within(dlg).getByRole('button', { name: 'Salvar alterações' }));
    expect(await screen.findByText('Cadastro atualizado')).toBeInTheDocument();
    const patch = chamadas.find((c) => c.metodo === 'PATCH')!;
    expect(patch.caminho).toBe('/patients/p1');
    expect(patch.corpo).toMatchObject({ convenio_id: '', plano_id: '', prontuario: 'PR-000001', carteirinha: 'CART-1',
      nome_social: 'Nome Social Fictício', acomodacao: 'apartamento' });
  });

  it('"Agendar" leva o paciente já escolhido para o agendamento', async () => {
    const user = userEvent.setup();
    montar('recepcao');
    const tabela = await buscar(user);
    await user.click(within(tabela).getByRole('button', { name: 'Agendar para Paciente Fictício Dois' }));
    expect(await screen.findByRole('button', { name: /Trocar paciente/ })).toBeInTheDocument();
    expect(screen.getByText(/PR-000002/)).toBeInTheDocument(); // no resumo do paciente, ao lado do CPF
    expect(window.location.pathname).toBe('/app/agendamento');
  });
});
