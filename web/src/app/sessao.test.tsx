import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '@/App';

// Dados fictícios: nenhum paciente ou usuário real.
const ME_RECEPCAO = {
  tenant_id: 't1', tenant: 'Hospital Exemplo', papel: 'recepcao', tipo_acesso: 'usuario', nome: 'Ana Teste',
  email: 'ana@exemplo.test', troca_senha_obrigatoria: false, fuso_horario: 'America/Fortaleza', licencas: { agendamento: true },
};

type Resposta = { status?: number; corpo: unknown };
let rotas: Record<string, Resposta | (() => Resposta)>;
const chamadas: { metodo: string; caminho: string; corpo?: unknown; auth?: string | null }[] = [];

beforeEach(() => {
  sessionStorage.clear();
  window.history.pushState({}, '', '/app/');
  chamadas.length = 0;
  rotas = {};
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const caminho = url.replace('/api/v1', '');
    const metodo = init.method ?? 'GET';
    const h = new Headers(init.headers);
    chamadas.push({ metodo, caminho, corpo: init.body ? JSON.parse(String(init.body)) : undefined, auth: h.get('authorization') });
    const r = rotas[`${metodo} ${caminho}`];
    const resp = typeof r === 'function' ? r() : r ?? { status: 404, corpo: { erro: { codigo: 'NAO_ENCONTRADO', mensagem: 'Rota fictícia ausente' } } };
    return new Response(JSON.stringify(resp.corpo), { status: resp.status ?? 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('login e sessão', () => {
  it('entra com e-mail e senha e guarda a sessão como o front atual', async () => {
    rotas['POST /auth/login'] = { corpo: { token: 'lss_ficticio', expira_em: '2030-01-01' } };
    rotas['GET /me'] = { corpo: ME_RECEPCAO };
    const u = userEvent.setup();
    render(<App />);
    await u.type(await screen.findByLabelText(/E-mail/), 'ana@exemplo.test');
    await u.type(screen.getByLabelText(/^Senha/), 'segredo-ficticio');
    await u.click(screen.getByRole('button', { name: 'Entrar' }));
    expect((await screen.findAllByText('Ana Teste')).length).toBeGreaterThan(0);
    expect(sessionStorage.getItem('ligasystemKey')).toBe('lss_ficticio');
    expect(chamadas.find((c) => c.caminho === '/me')?.auth).toBe('Bearer lss_ficticio');
  });

  it('recusa a chave do agente de IA, como o front atual', async () => {
    rotas['GET /me'] = { corpo: { ...ME_RECEPCAO, papel: 'api_bot_whatsapp', tipo_acesso: 'chave' } };
    const u = userEvent.setup();
    render(<App />);
    await u.click(await screen.findByRole('button', { name: /chave de API/ }));
    await u.type(screen.getByLabelText(/Chave de API/), 'ls_ficticia');
    await u.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Chave do agente de IA não acessa a interface web');
    expect(sessionStorage.getItem('ligasystemKey')).toBeNull();
  });

  it('pede a troca da senha provisória antes de abrir o app', async () => {
    sessionStorage.setItem('ligasystemKey', 'lss_ficticio');
    let trocou = false;
    rotas['GET /me'] = () => ({ corpo: { ...ME_RECEPCAO, troca_senha_obrigatoria: !trocou } });
    rotas['POST /auth/password'] = () => { trocou = true; return { corpo: { ok: true } }; };
    const u = userEvent.setup();
    render(<App />);
    expect(await screen.findByText(/troque a senha provisória/)).toBeInTheDocument();
    await u.type(screen.getByLabelText(/Senha atual/), 'provisoria');
    await u.type(screen.getByLabelText(/^Nova senha/), 'nova-senha-ficticia');
    await u.type(screen.getByLabelText(/Repita/), 'nova-senha-ficticia');
    await u.click(screen.getByRole('button', { name: /Salvar a senha/ }));
    expect((await screen.findAllByText('Ana Teste')).length).toBeGreaterThan(0);
    expect(chamadas.find((c) => c.caminho === '/auth/password')?.corpo).toEqual({ senha_atual: 'provisoria', nova_senha: 'nova-senha-ficticia' });
  });

  it('volta ao login com aviso quando a sessão expira', async () => {
    sessionStorage.setItem('ligasystemKey', 'lss_vencido');
    rotas['GET /me'] = { status: 401, corpo: { erro: { codigo: 'SESSAO_EXPIRADA', mensagem: 'Sessão encerrada ou expirada. Entre de novo.' } } };
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/sessão foi encerrada/i);
    expect(sessionStorage.getItem('ligasystemKey')).toBeNull();
  });

  it('mostra a licença inativa no login', async () => {
    sessionStorage.setItem('ligasystemKey', 'lss_ficticio');
    rotas['GET /me'] = { status: 402, corpo: { erro: { codigo: 'LICENCA_INATIVA', mensagem: 'Licença do módulo de agendamento inativa' } } };
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Licença do módulo de agendamento inativa');
  });

  it('sai encerrando a sessão na API e limpando rascunhos e a última aba', async () => {
    sessionStorage.setItem('ligasystemKey', 'lss_ficticio');
    sessionStorage.setItem('lsTab', 'agenda');
    sessionStorage.setItem('lsDraft:x', '{}');
    rotas['GET /me'] = { corpo: ME_RECEPCAO };
    rotas['POST /auth/logout'] = { corpo: { ok: true } };
    const u = userEvent.setup();
    render(<App />);
    const sair = await screen.findAllByRole('button', { name: 'Sair' });
    await u.click(sair[0]);
    expect(await screen.findByRole('button', { name: 'Entrar' })).toBeInTheDocument();
    expect(chamadas.some((c) => c.metodo === 'POST' && c.caminho === '/auth/logout')).toBe(true);
    expect(sessionStorage.length).toBe(0);
  });

  it('não abre a vitrine de design para quem não é administrador', async () => {
    sessionStorage.setItem('ligasystemKey', 'lss_ficticio');
    window.history.pushState({}, '', '/app/design');
    rotas['GET /me'] = { corpo: { ...ME_RECEPCAO, papel: 'farmacia' } };
    render(<App />);
    // A rota carrega o código da tela sob demanda; no CI isso pode passar de 1 s.
    expect(await screen.findByText('Seu perfil não tem acesso a esta tela', {}, { timeout: 8000 })).toBeInTheDocument();
  });

  it('aceita a volta do login do hospital (/#sso=) sem deixar o token na barra', async () => {
    window.history.pushState({}, '', '/app/#sso=lss_do_provedor');
    rotas['GET /me'] = { corpo: ME_RECEPCAO };
    render(<App />);
    expect((await screen.findAllByText('Ana Teste')).length).toBeGreaterThan(0);
    expect(location.hash).toBe('');
    expect(sessionStorage.getItem('ligasystemKey')).toBe('lss_do_provedor');
  });
});

describe('cliente da API', () => {
  it('monta a query string sem campos vazios', async () => {
    const { qs } = await import('@/api/cliente');
    expect(qs({ a: 1, b: '', c: undefined, d: null, e: 'x y' })).toBe('?a=1&e=x+y');
    expect(qs({})).toBe('');
  });
});
