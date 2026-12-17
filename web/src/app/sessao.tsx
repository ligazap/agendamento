import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ErroApi, gravarToken, lerToken, limparSessaoLocal, ouvirPerdaDeSessao } from '@/api/cliente';
import { buscarMe, entrarComSenha, lerRetornoSso, PAPEIS_SEM_INTERFACE, sairDaApi, trocarSenha, type Me } from '@/api/sessao';
import type { Papel } from './papeis';

export type EstadoSessao = 'sem-sessao' | 'carregando' | 'troca-senha' | 'pronto' | 'falha';

/** Usuário pronto para usar a interface: o papel já é um dos quatro de gente. */
export type MeInterface = Me & { papel: Papel };

interface Sessao {
  estado: EstadoSessao;
  me: MeInterface | null;
  /** Aviso para a tela de login (sessão expirada, chave sem acesso, licença inativa…). */
  aviso: string | null;
  /** Falha de rede ou do servidor ao abrir a sessão (o token continua guardado para tentar de novo). */
  falha: string | null;
  entrar: (email: string, senha: string) => Promise<void>;
  entrarComChave: (chave: string) => Promise<void>;
  sair: () => Promise<void>;
  trocar: (atual: string, nova: string) => Promise<void>;
  tentarDeNovo: () => void;
}

const Ctx = createContext<Sessao | null>(null);

export function SessaoProvider({ children }: { children: ReactNode }) {
  const cliente = useQueryClient();
  const [retornoSso] = useState(lerRetornoSso);
  const [token, setToken] = useState<string | null>(() => {
    if (retornoSso.token) gravarToken(retornoSso.token);
    return lerToken();
  });
  const [aviso, setAviso] = useState<string | null>(retornoSso.erro ?? null);
  // Enquanto confere uma senha ou chave nova, um 401 é erro do formulário, não sessão perdida.
  const abrindo = useRef(false);

  const encerrar = useCallback((msg: string | null) => {
    limparSessaoLocal();
    cliente.clear();
    setToken(null);
    setAviso(msg);
  }, [cliente]);

  useEffect(() => {
    ouvirPerdaDeSessao(() => !abrindo.current && encerrar('Sua sessão foi encerrada (expirou ou o acesso foi alterado). Entre de novo.'));
    return () => ouvirPerdaDeSessao(null);
  }, [encerrar]);

  // Respostas que invalidam a sessão voltam para o login com o motivo (o 401 já cai no ouvinte acima).
  const consulta = useQuery({
    queryKey: ['me', token],
    queryFn: async () => {
      try {
        const dados = await buscarMe();
        if (PAPEIS_SEM_INTERFACE[dados.papel]) encerrar(PAPEIS_SEM_INTERFACE[dados.papel]);
        return dados;
      } catch (e) {
        if (e instanceof ErroApi && e.status < 500 && e.status !== 401) encerrar(e.message);
        throw e;
      }
    },
    enabled: !!token,
    staleTime: Infinity,
    retry: (n, e) => !(e instanceof ErroApi && e.status < 500) && n < 2,
  });
  const me = consulta.data;
  const erro = consulta.error;

  let estado: EstadoSessao;
  if (!token) estado = 'sem-sessao';
  else if (consulta.isPending) estado = 'carregando';
  else if (erro) estado = erro instanceof ErroApi && erro.status < 500 ? 'sem-sessao' : 'falha';
  else if (!me || PAPEIS_SEM_INTERFACE[me.papel]) estado = 'sem-sessao';
  else if (me.troca_senha_obrigatoria) estado = 'troca-senha';
  else estado = 'pronto';

  const abrir = useCallback(async (novo: string) => {
    gravarToken(novo);
    setAviso(null);
    abrindo.current = true;
    // Confere antes de trocar de tela, para o erro aparecer no próprio formulário de login.
    const dados = await cliente.fetchQuery({ queryKey: ['me', novo], queryFn: buscarMe, staleTime: Infinity, retry: false })
      .catch((e) => { limparSessaoLocal(); throw e; })
      .finally(() => { abrindo.current = false; });
    if (PAPEIS_SEM_INTERFACE[dados.papel]) { limparSessaoLocal(); throw new Error(PAPEIS_SEM_INTERFACE[dados.papel]); }
    setToken(novo);
  }, [cliente]);

  const valor = useMemo<Sessao>(() => ({
    estado,
    me: estado === 'pronto' || estado === 'troca-senha' ? (me as MeInterface) : null,
    aviso,
    falha: estado === 'falha' ? (erro as Error).message : null,
    entrar: async (email, senha) => abrir(await entrarComSenha(email, senha)),
    entrarComChave: async (chave) => abrir(chave.trim()),
    sair: async () => {
      if (me?.tipo_acesso === 'usuario') await sairDaApi().catch(() => {});
      encerrar(null);
    },
    trocar: async (atual, nova) => {
      await trocarSenha(atual, nova);
      await cliente.invalidateQueries({ queryKey: ['me'] });
    },
    tentarDeNovo: () => { void consulta.refetch(); },
  }), [estado, me, aviso, erro, abrir, encerrar, cliente, consulta]);

  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

export function useSessao() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSessao fora do SessaoProvider');
  return s;
}

/** Só para telas que rodam com a sessão pronta (dentro do app). */
export function useMe(): MeInterface {
  const { me } = useSessao();
  if (!me) throw new Error('Sessão não está pronta');
  return me;
}
