import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '@/App';
import type { ItemAgenda } from '@/api/agenda';
import { acoesPara, agruparPorTipo, contarPorStatus } from './acoes';

// Tudo fictício: nenhum paciente, prestador ou hospital real.
const me = (papel: string) => ({
  tenant_id: 't1', tenant: 'Hospital Exemplo', papel, tipo_acesso: 'usuario', nome: 'Pessoa Teste',
  email: 'teste@exemplo.test', troca_senha_obrigatoria: false, fuso_horario: 'America/Fortaleza',
});
const item = (p: Partial<ItemAgenda>): ItemAgenda => ({
  id: 'a1', protocolo: 'AG-FICT-1', status: 'agendado', tipo: 'consulta', subtipo: 'primeira_vez',
  start_at: '2030-03-04T13:00:00.000Z', end_at: '2030-03-04T13:30:00.000Z', origem: 'recepcao', validacao_farmaceutica: 'nao_aplicavel',
  encaixe_motivo: null, alertas_estoque: [], paciente: 'Paciente Fictício Um', prontuario: 'P-0001', procedimento: 'Consulta exemplo',
  protocolo_terapeutico: null, profissional: 'Dra. Exemplo Um', sala: 'Consultório 1', poltrona: null, equipamento: null,
  status_financeiro: 'autorizado', convenio: 'Convênio Exemplo', fracao: null, fracoes: null, ...p,
});
const LISTA: ItemAgenda[] = [
  item({ id: 'a1', protocolo: 'AG-FICT-1', status: 'agendado', status_financeiro: 'pendente_autorizacao' }),
  item({ id: 'a2', protocolo: 'AG-FICT-2', status: 'confirmado', paciente: 'Paciente Fictício Dois', start_at: '2030-03-04T14:00:00.000Z', end_at: '2030-03-04T14:30:00.000Z' }),
  item({ id: 'a3', protocolo: 'AG-FICT-3', status: 'em_atendimento', tipo: 'medicacao', paciente: 'Paciente Fictício Três', procedimento: 'Infusão exemplo',
    protocolo_terapeutico: 'PROT-A', validacao_farmaceutica: 'pendente', profissional: null, sala: 'Infusão', poltrona: 'P1' }),
];

type Resp = { status?: number; corpo: unknown };
let rotas: Record<string, (q: URLSearchParams, corpo: unknown) => Resp>;
const chamadas: { metodo: string; caminho: string; q: URLSearchParams; corpo?: unknown; cabecalhos: Headers }[] = [];

function montar(papel: string) {
  rotas = {
    'GET /me': () => ({ corpo: me(papel) }),
    'GET /appointments': (q) => ({ corpo: { data: q.get('data'), agendamentos: q.get('data') === '2030-03-04' ? LISTA : [] } }),
    'GET /cancellation-reasons': () => ({ corpo: { motivos: [
      { id: '11111111-1111-4111-8111-111111111111', nome: 'Pedido do paciente', categoria_nome: 'Paciente', ativo: true },
      { id: '22222222-2222-4222-8222-222222222222', nome: 'Motivo antigo', categoria_nome: 'Paciente', ativo: false },
    ] } }),
    'GET /appointments/a2': () => ({ corpo: {
      id: 'a2', protocolo: 'AG-FICT-2', status: 'confirmado', tipo: 'consulta', paciente: { nome: 'Paciente Fictício Dois', cpf: '00000000000', prontuario: 'P-0002' },
      procedimento: { nome: 'Consulta exemplo' }, inicio: '2030-03-04T14:00:00.000Z', inicio_local: '04/03/2030 11:00', dia_semana: 'segunda-feira',
      profissional: { nome: 'Dra. Exemplo Um' }, local: { sala: 'Consultório 1', andar: '2º' },
      financeiro: { status: 'autorizado', convenio: 'Convênio Exemplo', guia: 'G-1', valor_previsto: 0, avisos: ['Aviso fictício do convênio'] },
      estoque: { reservas: [] }, mensagem_whatsapp: 'Mensagem fictícia de confirmação',
    } }),
    'PATCH /appointments/a1/confirm': () => ({ corpo: { ok: true } }),
    'PATCH /appointments/a2/cancel': () => ({ corpo: { estoque_estornado_itens: 0, fila_espera_notificados: 2 } }),
    'POST /queue/tickets': () => ({ corpo: { senha: 'A001', sala: { nome: 'Recepção 1' } } }),
    'PATCH /appointments/a3/pharma-validation': () => ({ corpo: { ok: true } }),
  };
  window.history.pushState({}, '', '/app/agenda');
  return render(<App />);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-03-04T12:00:00.000Z')); // 9h em Fortaleza
  sessionStorage.clear();
  sessionStorage.setItem('ligasystemKey', 'lss_ficticio');
  chamadas.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = new URL(url, 'http://local');
    const caminho = u.pathname.replace('/api/v1', '');
    const metodo = init.method ?? 'GET';
    const corpo = init.body ? JSON.parse(String(init.body)) : undefined;
    chamadas.push({ metodo, caminho, q: u.searchParams, corpo, cabecalhos: new Headers(init.headers) });
    const r = rotas[`${metodo} ${caminho}`]?.(u.searchParams, corpo) ?? { status: 404, corpo: { erro: { codigo: 'NAO_ENCONTRADO', mensagem: 'Rota fictícia ausente' } } };
    return new Response(JSON.stringify(r.corpo), { status: r.status ?? 200 });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('regras da agenda do dia (iguais ao front atual)', () => {
  it('mostra a cada perfil só as ações que a API permite', () => {
    const [ag, conf, atend] = LISTA;
    expect(acoesPara(ag, 'recepcao', true)).toEqual(['confirmar', 'chegada', 'checkin', 'falta', 'cancelar', 'guia']);
    expect(acoesPara(conf, 'recepcao', false)).toEqual(['checkin', 'falta', 'cancelar']);
    expect(acoesPara(atend, 'recepcao', true)).toEqual(['realizado']);
    expect(acoesPara(atend, 'farmacia', true)).toEqual(['farmacia']);
    expect(acoesPara(ag, 'farmacia', true)).toEqual([]);
    expect(acoesPara(ag, 'faturamento', true)).toEqual(['guia']);
    expect(acoesPara(atend, 'admin', true)).toEqual(['realizado', 'farmacia']);
  });

  it('agrupa por tipo na ordem fixa e conta por situação', () => {
    const lista = [LISTA[2], LISTA[0], LISTA[1]];
    expect(agruparPorTipo(lista).map(([t, l]) => [t, l.length])).toEqual([['consulta', 2], ['medicacao', 1]]);
    expect(contarPorStatus(LISTA)).toEqual({ agendado: 1, confirmado: 1, em_atendimento: 1 });
  });
});

describe('tela da agenda do dia', () => {
  it('lista o dia por tipo e confirma a presença pela recepção', async () => {
    const u = userEvent.setup();
    montar('recepcao');
    expect(await screen.findByRole('heading', { name: /Consultas/ }, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Central de infusão/ })).toBeInTheDocument();
    expect(chamadas.find((c) => c.caminho === '/appointments')?.q.get('data')).toBe('2030-03-04');
    expect(screen.getByText('Paciente Fictício Dois')).toBeInTheDocument();
    expect(screen.getAllByText('Aguardando autorização').length).toBeGreaterThan(0);

    await u.click(screen.getByRole('button', { name: 'Confirmar: Paciente Fictício Um, 10:00' }));
    expect(await screen.findByText('Presença confirmada')).toBeInTheDocument();
    expect(chamadas.some((c) => c.metodo === 'PATCH' && c.caminho === '/appointments/a1/confirm')).toBe(true);
  });

  it('cancela só com motivo e manda a chave de idempotência', async () => {
    const u = userEvent.setup();
    montar('recepcao');
    await u.click(await screen.findByRole('button', { name: 'Cancelar: Paciente Fictício Dois, 11:00' }, { timeout: 8000 }));
    const form = await screen.findByRole('form', { name: 'Cancelar agendamento' });
    const enviar = screen.getByRole('button', { name: 'Cancelar agendamento' });
    expect(enviar).toBeDisabled();
    const motivo = await within(form).findByRole('combobox', { name: 'Motivo' });
    expect(within(motivo).queryByText(/Motivo antigo/)).toBeNull();
    await u.selectOptions(motivo, '11111111-1111-4111-8111-111111111111');
    await u.click(enviar);
    expect(await screen.findByText(/fila notificada: 2/)).toBeInTheDocument();
    const c = chamadas.find((x) => x.caminho === '/appointments/a2/cancel');
    expect(c?.corpo).toEqual({ motivo_id: '11111111-1111-4111-8111-111111111111' });
    expect(c?.cabecalhos.get('idempotency-key')).toBeTruthy();
  });

  it('gera a senha da chegada com a prioridade escolhida', async () => {
    const u = userEvent.setup();
    montar('recepcao');
    await u.click(await screen.findByRole('button', { name: 'Chegada (senha): Paciente Fictício Um, 10:00' }, { timeout: 8000 }));
    await u.selectOptions(await screen.findByRole('combobox', { name: 'Atendimento prioritário' }), 'gestante');
    await u.click(screen.getByRole('button', { name: 'Gerar senha' }));
    expect(await screen.findByText('Senha A001 · Recepção 1')).toBeInTheDocument();
    expect(chamadas.find((x) => x.caminho === '/queue/tickets')?.corpo).toEqual({ protocolo: 'AG-FICT-1', prioridade: 'gestante' });
  });

  it('em outro dia não oferece a chegada, e o dia vazio avisa', async () => {
    const u = userEvent.setup();
    montar('recepcao');
    await screen.findByRole('heading', { name: /Consultas/ }, { timeout: 8000 });
    await u.click(screen.getByRole('button', { name: 'Próximo dia' }));
    expect(await screen.findByText('Nenhum agendamento para estes filtros')).toBeInTheDocument();
    expect(chamadas.some((c) => c.caminho === '/appointments' && c.q.get('data') === '2030-03-05')).toBe(true);
  });

  it('a farmácia só valida a prescrição pendente', async () => {
    const u = userEvent.setup();
    montar('farmacia');
    await screen.findByRole('heading', { name: /Consultas/ }, { timeout: 8000 });
    expect(screen.queryByRole('button', { name: /^Confirmar:/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Novo agendamento/ })).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Validar prescrição: Paciente Fictício Três, 10:00' }));
    await u.click(await screen.findByRole('button', { name: 'Registrar' }));
    expect(await screen.findByText('Parecer da farmácia registrado')).toBeInTheDocument();
    expect(chamadas.find((x) => x.caminho === '/appointments/a3/pharma-validation')?.corpo).toEqual({ status: 'validado' });
  });

  it('abre os detalhes do agendamento', async () => {
    const u = userEvent.setup();
    montar('faturamento');
    await u.click(await screen.findByRole('button', { name: 'Detalhes de Paciente Fictício Dois, 11:00' }, { timeout: 8000 }));
    const janela = await screen.findByRole('dialog');
    expect(await within(janela).findByText('Mensagem fictícia de confirmação')).toBeInTheDocument();
    expect(within(janela).getByText('Aviso fictício do convênio')).toBeInTheDocument();
    expect(within(janela).getByText(/CPF 000\.000\.000-00/)).toBeInTheDocument();
  });
});
