import { api, ErroApi } from './cliente';
import type { Papel } from '@/app/papeis';

export interface Me {
  tenant_id: string;
  tenant: string;
  papel: Papel | 'api_bot_whatsapp' | 'integracao_fhir';
  tipo_acesso: 'usuario' | 'chave';
  nome: string;
  email?: string | null;
  troca_senha_obrigatoria: boolean;
  fuso_horario: string;
  licencas?: Record<string, boolean>;
  politicas?: Record<string, unknown>;
}

/** Mesmas regras do front atual: chaves de robô e de integração não entram na interface. */
export const PAPEIS_SEM_INTERFACE: Record<string, string> = {
  api_bot_whatsapp: 'Chave do agente de IA não acessa a interface web',
  integracao_fhir: 'Chave de integração FHIR não acessa a interface web',
};

export const buscarMe = () => api<Me>('GET', '/me');

export async function entrarComSenha(email: string, senha: string): Promise<string> {
  const r = await fetch('/api/v1/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, senha }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErroApi(j?.erro?.mensagem ?? `Falha no login (HTTP ${r.status})`, r.status, j?.erro?.codigo);
  return j.token as string;
}

/** Login pelo provedor do hospital: o e-mail diz qual hospital. Devolve o endereço do provedor ou null. */
export async function descobrirSso(email: string): Promise<string | null> {
  const r = await fetch('/api/v1/auth/sso/discover', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErroApi(j?.erro?.mensagem ?? 'E-mail inválido', r.status, j?.erro?.codigo);
  return j.sso ? (j.url as string) : null;
}

export const sairDaApi = () => api<{ ok: true }>('POST', '/auth/logout');
export const trocarSenha = (senha_atual: string, nova_senha: string) =>
  api<{ ok: true }>('POST', '/auth/password', { senha_atual, nova_senha });

/** Volta do provedor: /#sso=<token> ou /#sso_erro=<mensagem>. Tira o token da barra de endereço. */
export function lerRetornoSso(): { token?: string; erro?: string } {
  const h = new URLSearchParams(location.hash.slice(1));
  if (!h.has('sso') && !h.has('sso_erro')) return {};
  history.replaceState(null, '', location.pathname + location.search);
  return h.get('sso') ? { token: h.get('sso')! } : { erro: h.get('sso_erro') ?? 'Falha no login' };
}
