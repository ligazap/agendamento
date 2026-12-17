import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { App } from '@/App';
import type { PedidoEspera } from '@/api/espera';

// Tudo fictício: nenhum paciente ou hospital real.
const me = (papel: string) => ({
  tenant_id: 't1', tenant: 'Hospital Exemplo', papel, tipo_acesso: 'usuario', nome: 'Pessoa Teste',
  email: 'teste@exemplo.test', troca_senha_obrigatoria: false, fuso_horario: 'America/Fortaleza',
});
const pedido = (p: Partial<PedidoEspera>): PedidoEspera => ({
  id: 'w1', status: 'aguardando', prioridade: 'normal', tipo: 'consulta', periodo: 'manha', origem: 'whatsapp_ia',
  created_at: '2030-03-01T13:00:00.000Z', notified_at: null, paciente: 'Paciente Fictício Um', telefone: '+5585900000001',
  procedimento: null, especialidade: 'Especialidade Exemplo', prazo_clinico: null, motivo_prazo: null, ...p,
});
const FILA = [
  pedido({ id: 'w1', prioridade: 'urgente', prazo_clinico: '2030-03-02', motivo_prazo: 'Motivo fictício', tipo: 'exame', procedimento: 'Exame exemplo', especialidade: null }),
  pedido({ id: 'w2', prioridade: 'alta', status: 'notificado', notified_at: '2030-03-04T11:30:00.000Z', paciente: 'Paciente Fictício Dois', origem: 'recepcao' }),
  pedido({ id: 'w3', paciente: 'Paciente Fictício Três', telefone: null, periodo: 'qualquer' }),
];
let fila: PedidoEspera[] = FILA;

function montar(papel: string) {
  const rotas: Record<string, () => unknown> = { 'GET /me': () => me(papel), 'GET /waitlist': () => ({ fila }) };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const caminho = new URL(url, 'http://local').pathname.replace('/api/v1', '');
    const r = rotas[`${init.method ?? 'GET'} ${caminho}`];
    return r ? new Response(JSON.stringify(r()), { status: 200 })
      : new Response(JSON.stringify({ erro: { codigo: 'NAO_ENCONTRADO', mensagem: 'Rota fictícia ausente' } }), { status: 404 });
  }));
  window.history.pushState({}, '', '/app/espera');
  return render(<App />);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-03-04T12:00:00.000Z'));
  sessionStorage.clear();
  sessionStorage.setItem('ligasystemKey', 'lss_ficticio');
  fila = FILA;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('tela Fila de espera', () => {
  it('lista na ordem da API, com prazo vencido, aviso da vaga e o resumo', async () => {
    montar('farmacia');
    const tabela = await screen.findByRole('table', { name: 'Fila de espera' });
    const linhas = within(tabela).getAllByRole('row').slice(1);
    expect(linhas.map((l) => within(l).getAllByRole('cell')[0].textContent)).toEqual(['1', '2', '3']);
    expect(within(linhas[0]).getByText('Paciente Fictício Um')).toBeInTheDocument();
    expect(within(linhas[0]).getByText(/02\/03\/2030 \(vencido\)/)).toBeInTheDocument();
    expect(within(linhas[0]).getByText('Motivo fictício')).toBeInTheDocument();
    expect(within(linhas[0]).getByText(/Exame · Exame exemplo/)).toBeInTheDocument();
    expect(within(linhas[1]).getByText('avisado 04/03/2030 08:30')).toBeInTheDocument();
    expect(within(linhas[1]).getByText('Recepção')).toBeInTheDocument();
    expect(within(linhas[2]).getByText('período: qualquer horário')).toBeInTheDocument();
    expect(within(linhas[2]).getByText('sem prazo')).toBeInTheDocument();
    const resumo = screen.getByRole('region', { name: 'Resumo da fila de espera' });
    expect(within(resumo).getByText('Prazo vencido')).toBeInTheDocument();
  });

  it('mostra o aviso quando ninguém aguarda vaga', async () => {
    fila = [];
    montar('recepcao');
    expect(await screen.findByText('Ninguém na fila de espera')).toBeInTheDocument();
  });
});
