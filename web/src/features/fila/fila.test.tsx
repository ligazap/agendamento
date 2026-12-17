import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '@/App';
import type { Senha } from '@/api/fila';
import { acoesDaSenha } from './acoes';

// Tudo fictício: nenhum paciente, sala ou hospital real.
const me = (papel: string) => ({
  tenant_id: 't1', tenant: 'Hospital Exemplo', papel, tipo_acesso: 'usuario', nome: 'Pessoa Teste',
  email: 'teste@exemplo.test', troca_senha_obrigatoria: false, fuso_horario: 'America/Fortaleza',
});
const SALA1 = '11111111-1111-4111-8111-111111111111';
const SALA2 = '22222222-2222-4222-8222-222222222222';
const CATALOGO = {
  procedimentos: [], protocolos_terapeuticos: [], profissionais: [], convenios: [],
  salas: [{ id: SALA1, nome: 'Consultório Exemplo 1' }, { id: SALA2, nome: 'Sala Exemplo 2' }],
};
const senha = (p: Partial<Senha>): Senha => ({
  id: 's1', senha: 'A001', dia: '2030-03-04', situacao: 'aguardando', prioridade: 0, motivo_prioridade: null,
  paciente: { nome: 'Paciente Fictício Um', prontuario: 'PR-000001' },
  agendamento: { id: 'a1', protocolo: 'AG-FICT-1', inicio: '2030-03-04T12:30:00.000Z', situacao: 'presente', procedimento: 'Consulta exemplo' },
  sala: { id: SALA1, nome: 'Consultório Exemplo 1' }, chamada: null,
  chegada_em: '2030-03-04T12:10:00.000Z', chegada_por: 'recepcao', inicio_atendimento_em: null, espera_min: 12, cancelamento: null, ...p,
});
const SENHAS = [
  senha({}),
  senha({ id: 's2', senha: 'P002', prioridade: 1, motivo_prioridade: 'gestante', chegada_por: 'portal',
    paciente: { nome: 'Paciente Fictício Dois', prontuario: 'PR-000002' } }),
  senha({ id: 's3', senha: 'A003', situacao: 'chamado', paciente: { nome: 'Paciente Fictício Três', prontuario: 'PR-000003' },
    chamada: { em: '2030-03-04T12:20:00.000Z', primeira_em: '2030-03-04T12:15:00.000Z', sala: 'Consultório Exemplo 1', vezes: 2, por: 'Pessoa Teste' } }),
];
const FILA = { dia: '2030-03-04', senhas: SENHAS, resumo: { aguardando: 2, chamados: 1, em_atendimento: 0, ausentes: 0, espera_media_min: 12, espera_mediana_min: 12, espera_maxima_min: 12 } };
const PAINEL = { id: 'tv1', nome: 'TV da recepção exemplo', salas: [], mostrar_nome: false, chegada_pelo_portal: false, criado_por: 'Pessoa Teste', criado_em: '2030-03-01T12:00:00.000Z', revogado: null };

type Resp = { status?: number; corpo: unknown };
let rotas: Record<string, (q: URLSearchParams, corpo: unknown) => Resp>;
const chamadas: { metodo: string; caminho: string; q: URLSearchParams; corpo?: unknown }[] = [];

function montar(papel: string) {
  rotas = {
    'GET /me': () => ({ corpo: me(papel) }),
    'GET /catalog': () => ({ corpo: CATALOGO }),
    'GET /queue': () => ({ corpo: FILA }),
    'GET /queue/panels': () => ({ corpo: { paineis: [PAINEL] } }),
    'POST /queue/panels': (_q, c) => ({ status: 201, corpo: { ...PAINEL, id: 'tv2', ...(c as object), link: 'https://exemplo.test/tv/token-ficticio' } }),
    'POST /queue/tickets': (_q, c) => (c as { protocolo: string }).protocolo === 'AG-ERRO'
      ? { status: 404, corpo: { erro: { codigo: 'NAO_ENCONTRADO', mensagem: 'Agendamento não encontrado' } } }
      : { status: 201, corpo: senha({ id: 's9', senha: 'A009' }) },
    'POST /queue/next': (_q, c) => ({ corpo: senha({ situacao: 'chamado', chamada: { em: '2030-03-04T12:40:00.000Z', primeira_em: '2030-03-04T12:40:00.000Z', sala: (c as { sala_id: string }).sala_id === SALA2 ? 'Sala Exemplo 2' : 'Consultório Exemplo 1', vezes: 1, por: 'Pessoa Teste' } }) }),
    'POST /queue/tickets/s3/start': () => ({ corpo: senha({ id: 's3', situacao: 'em_atendimento' }) }),
    'POST /queue/tickets/s1/cancel': () => ({ corpo: senha({ situacao: 'cancelado' }) }),
    'POST /queue/tickets/s1/priority': () => ({ corpo: senha({ motivo_prioridade: 'idoso_60' }) }),
  };
  window.history.pushState({}, '', '/app/fila');
  return render(<App />);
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

describe('ações da senha', () => {
  it('seguem o perfil e a situação, como no front atual', () => {
    expect(acoesDaSenha({ situacao: 'aguardando', motivo_prioridade: null }, 'recepcao')).toEqual(['chamar', 'prioridade', 'cancelar']);
    expect(acoesDaSenha({ situacao: 'chamado', motivo_prioridade: null }, 'recepcao')).toEqual(['rechamar', 'iniciar', 'ausente', 'cancelar']);
    expect(acoesDaSenha({ situacao: 'ausente', motivo_prioridade: 'idoso_80' }, 'recepcao')).toEqual(['chamar', 'voltar', 'cancelar']);
    expect(acoesDaSenha({ situacao: 'aguardando', motivo_prioridade: null }, 'farmacia')).toEqual(['chamar']);
    expect(acoesDaSenha({ situacao: 'aguardando', motivo_prioridade: null }, 'faturamento')).toEqual([]);
    expect(acoesDaSenha({ situacao: 'em_atendimento', motivo_prioridade: null }, 'admin')).toEqual([]);
  });
});

describe('tela Fila e chamada', () => {
  it('mostra o resumo e as senhas, com prioridade, portal e chamadas', async () => {
    montar('recepcao');
    const tabela = await screen.findByRole('table', { name: 'Senhas de hoje' });
    expect(screen.getByRole('heading', { name: 'Fila e chamada' })).toBeInTheDocument();
    expect(within(tabela).getByText('P002')).toBeInTheDocument();
    expect(within(tabela).getByText(/prioridade: gestante/i)).toBeInTheDocument();
    expect(within(tabela).getByText('chegou pelo portal')).toBeInTheDocument();
    expect(within(tabela).getByText(/chegou 09:10 · espera 12 min · chamado 2x/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Resumo da fila' })).toBeInTheDocument();
    expect(screen.queryByText('Painéis de TV')).not.toBeInTheDocument();
  });

  it('a recepção registra a chegada pelo protocolo e vê o erro no formulário', async () => {
    const user = userEvent.setup();
    montar('recepcao');
    await screen.findByRole('table', { name: 'Senhas de hoje' });
    await user.click(screen.getByRole('button', { name: 'Registrar chegada' }));
    const dialogo = await screen.findByRole('dialog', { name: 'Registrar chegada' });
    await user.type(within(dialogo).getByRole('textbox', { name: /Protocolo/ }), 'AG-ERRO');
    await user.click(within(dialogo).getByRole('button', { name: 'Gerar senha' }));
    expect(await within(dialogo).findByText('Agendamento não encontrado')).toBeInTheDocument();
    await user.clear(within(dialogo).getByRole('textbox', { name: /Protocolo/ }));
    await user.type(within(dialogo).getByRole('textbox', { name: /Protocolo/ }), 'AG-FICT-9');
    await user.click(within(dialogo).getByRole('button', { name: 'Gerar senha' }));
    expect(await screen.findByText('Senha A009 · Consultório Exemplo 1')).toBeInTheDocument();
    expect(chamadas.filter((c) => c.caminho === '/queue/tickets').at(-1)?.corpo).toEqual({ protocolo: 'AG-FICT-9' });
  });

  it('chamar o próximo pede a sala e chama nela', async () => {
    const user = userEvent.setup();
    montar('recepcao');
    await screen.findByRole('table', { name: 'Senhas de hoje' });
    const botao = screen.getByRole('button', { name: 'Chamar o próximo' });
    expect(botao).toBeDisabled();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sala' }), SALA2);
    expect(botao).toBeEnabled();
    await user.click(botao);
    expect(await screen.findByText('A001 · Paciente Fictício Um chamada para Sala Exemplo 2')).toBeInTheDocument();
    expect(chamadas.find((c) => c.caminho === '/queue/next')?.corpo).toEqual({ sala_id: SALA2 });
    expect(chamadas.filter((c) => c.caminho === '/queue').at(-1)?.q.get('sala_id')).toBe(SALA2);
  });

  it('inicia o atendimento e cancela com motivo', async () => {
    const user = userEvent.setup();
    montar('recepcao');
    const tabela = await screen.findByRole('table', { name: 'Senhas de hoje' });
    await user.click(within(tabela).getByRole('button', { name: 'Iniciar atendimento: senha A003, Paciente Fictício Três' }));
    expect(await screen.findByText('A003: atendimento iniciado')).toBeInTheDocument();
    await user.click(within(tabela).getByRole('button', { name: 'Cancelar: senha A001, Paciente Fictício Um' }));
    const dialogo = await screen.findByRole('dialog', { name: 'Cancelar senha' });
    await user.type(within(dialogo).getByRole('textbox', { name: /Motivo/ }), 'Paciente desistiu');
    await user.click(within(dialogo).getByRole('button', { name: 'Cancelar senha' }));
    expect(await screen.findByText('Senha A001 cancelada')).toBeInTheDocument();
    expect(chamadas.find((c) => c.caminho === '/queue/tickets/s1/cancel')?.corpo).toEqual({ motivo: 'Paciente desistiu' });
  });

  it('a farmácia chama mas não registra chegada, prioridade nem cancelamento', async () => {
    montar('farmacia');
    const tabela = await screen.findByRole('table', { name: 'Senhas de hoje' });
    expect(within(tabela).getByRole('button', { name: 'Chamar: senha A001, Paciente Fictício Um' })).toBeInTheDocument();
    expect(within(tabela).queryByRole('button', { name: /^Cancelar/ })).not.toBeInTheDocument();
    expect(within(tabela).queryByRole('button', { name: /^Prioridade/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Registrar chegada' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chamar o próximo' })).toBeInTheDocument();
  });

  it('o faturamento só acompanha a fila', async () => {
    montar('faturamento');
    const tabela = await screen.findByRole('table', { name: 'Senhas de hoje' });
    expect(within(tabela).queryByRole('button', { name: /senha A00/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Chamar o próximo' })).not.toBeInTheDocument();
  });

  it('a administração vê os painéis de TV e cria um com link', async () => {
    const user = userEvent.setup();
    montar('admin');
    expect(await screen.findByText('TV da recepção exemplo')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Novo painel' }));
    const dialogo = await screen.findByRole('dialog', { name: /Novo painel/ });
    await user.type(within(dialogo).getByRole('textbox', { name: /Nome/ }), 'TV do térreo exemplo');
    await user.click(within(dialogo).getByRole('checkbox', { name: 'Sala Exemplo 2' }));
    await user.click(within(dialogo).getByRole('button', { name: 'Criar painel' }));
    expect(await screen.findByText('https://exemplo.test/tv/token-ficticio')).toBeInTheDocument();
    expect(chamadas.find((c) => c.metodo === 'POST' && c.caminho === '/queue/panels')?.corpo)
      .toEqual({ nome: 'TV do térreo exemplo', salas: [SALA2], mostrar_nome: false, chegada_pelo_portal: false });
  });
});
