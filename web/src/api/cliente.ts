/**
 * Cliente da API do LigaSystem. Mesma sessão do front atual: o token fica em sessionStorage
 * ('ligasystemKey') e vai no cabeçalho Bearer. Como o app novo é servido na mesma origem (/app/),
 * entrar num lado vale para o outro na mesma aba.
 */
export const CHAVE_SESSAO = 'ligasystemKey';

export const lerToken = () => sessionStorage.getItem(CHAVE_SESSAO);
export const gravarToken = (t: string) => sessionStorage.setItem(CHAVE_SESSAO, t);

/** Saída: token, rascunhos e a última aba não passam para o próximo usuário desta aba do navegador. */
export function limparSessaoLocal() {
  sessionStorage.removeItem(CHAVE_SESSAO);
  Object.keys(sessionStorage)
    .filter((k) => k.startsWith('lsDraft:') || k === 'lsCampos' || k === 'lsTab')
    .forEach((k) => sessionStorage.removeItem(k));
}

export class ErroApi extends Error {
  constructor(mensagem: string, readonly status: number, readonly codigo?: string, readonly detalhes?: unknown) {
    super(mensagem);
    this.name = 'ErroApi';
  }
}

type Ouvinte = (e: ErroApi) => void;
let aoPerderSessao: Ouvinte | null = null;
/** Chamado quando a API responde 401 (sessão expirou ou o acesso foi alterado). */
export const ouvirPerdaDeSessao = (fn: Ouvinte | null) => { aoPerderSessao = fn; };

export async function api<T>(
  metodo: string, caminho: string, corpo?: unknown, cabecalhos: Record<string, string> = {},
  /** signal: cancela a requisição (o TanStack Query passa o dele quando a chave muda). */
  opcoes: { signal?: AbortSignal } = {},
): Promise<T> {
  const token = lerToken();
  const r = await fetch('/api/v1' + caminho, {
    method: metodo,
    signal: opcoes.signal,
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(corpo === undefined ? {} : { 'content-type': 'application/json' }),
      ...cabecalhos,
    },
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new ErroApi(json?.erro?.mensagem ?? `Falha na comunicação (HTTP ${r.status})`, r.status, json?.erro?.codigo, json?.erro?.detalhes);
    if (r.status === 401 && token) aoPerderSessao?.(e);
    throw e;
  }
  return json as T;
}

/** Monta a query string sem campos vazios. */
export function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : '';
}
