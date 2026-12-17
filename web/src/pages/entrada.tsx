import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { KeyRound, LogIn, ShieldCheck, Building2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Marca } from '@/components/layout/marca';
import { useSessao } from '@/app/sessao';
import { descobrirSso } from '@/api/sessao';
import { ErroApi } from '@/api/cliente';

/** Moldura das telas fora do app (login, troca de senha, aguardando o servidor). */
function Moldura({ titulo, subtitulo, children }: { titulo: string; subtitulo?: ReactNode; children: ReactNode }) {
  const reduzir = useReducedMotion();
  return (
    <div className="app-aurora grid min-h-dvh place-items-center px-4 py-10">
      <motion.main
        initial={reduzir ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
        className="glass w-full max-w-[420px] rounded-xl border border-line p-6 shadow-lg sm:p-8"
      >
        <Marca className="mb-6" />
        <h1 className="text-xl font-semibold tracking-tight text-ink">{titulo}</h1>
        {subtitulo ? <p className="mt-1 text-sm text-ink-2">{subtitulo}</p> : null}
        <div className="mt-5">{children}</div>
      </motion.main>
    </div>
  );
}

function Erro({ texto }: { texto: string | null }) {
  return texto ? (
    <p role="alert" className="rounded-md border border-[var(--st-urgente)]/30 bg-[var(--st-urgente-bg)] px-3 py-2 text-sm text-[var(--st-urgente)]">{texto}</p>
  ) : null;
}

/** O plano gratuito do Render dorme sem uso; avisa quando o login demora. */
function useAcordando(ativo: boolean) {
  const [acordando, setAcordando] = useState(false);
  useEffect(() => {
    if (!ativo) return;
    const t = setTimeout(() => setAcordando(true), 2500);
    return () => { clearTimeout(t); setAcordando(false); };
  }, [ativo]);
  return acordando;
}

export function TelaLogin() {
  const { entrar, entrarComChave, aviso } = useSessao();
  const [modoChave, setModoChave] = useState(false);
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [chave, setChave] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const acordando = useAcordando(enviando);
  const campoEmail = useRef<HTMLInputElement>(null);

  const enviar = async (ev: FormEvent) => {
    ev.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      if (modoChave) await entrarComChave(chave);
      else await entrar(email.trim(), senha);
      setSenha('');
    } catch (e) {
      setErro(modoChave && e instanceof ErroApi && e.status === 401 ? 'Chave inválida, desativada ou de hospital inativo.' : (e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const sso = async () => {
    setErro(null);
    if (!email.trim()) { setErro('Digite o seu e-mail do hospital e clique de novo.'); campoEmail.current?.focus(); return; }
    try {
      const url = await descobrirSso(email.trim());
      if (!url) { setErro('O domínio deste e-mail não usa login pelo provedor. Entre com e-mail e senha.'); return; }
      location.assign(url);
    } catch (e) { setErro((e as Error).message); }
  };

  return (
    <Moldura titulo="Entrar" subtitulo="Use o acesso que o administrador do hospital criou para você.">
      <form onSubmit={enviar} className="grid gap-4">
        <Erro texto={erro ?? aviso} />
        {modoChave ? (
          <Field rotulo="Chave de API" obrigatorio>
            {(p) => <Input {...p} type="password" autoComplete="off" placeholder="ls_xxxxxx_..." value={chave} onChange={(e) => setChave(e.target.value)} required />}
          </Field>
        ) : (
          <>
            <Field rotulo="E-mail" obrigatorio>
              {(p) => <Input {...p} ref={campoEmail} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />}
            </Field>
            <Field rotulo="Senha" obrigatorio>
              {(p) => <Input {...p} type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} required />}
            </Field>
          </>
        )}
        <Button type="submit" size="lg" carregando={enviando}><LogIn aria-hidden />Entrar</Button>
        {acordando ? <p role="status" className="text-center text-sm text-ink-3">O servidor está acordando. Isso pode levar até um minuto.</p> : null}
        {!modoChave ? (
          <Button type="button" variant="secondary" onClick={sso}><Building2 aria-hidden />Entrar com o login do hospital</Button>
        ) : null}
        <Button type="button" variant="link" size="sm" className="justify-self-center" onClick={() => { setModoChave(!modoChave); setErro(null); }}>
          <KeyRound aria-hidden />{modoChave ? 'Entrar com e-mail e senha' : 'Entrar com chave de API'}
        </Button>
      </form>
    </Moldura>
  );
}

export function TelaTrocaSenha({ obrigatoria, aoCancelar, aoTrocou }: { obrigatoria: boolean; aoCancelar: () => void; aoTrocou: () => void }) {
  const { trocar } = useSessao();
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [repete, setRepete] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const enviar = async (ev: FormEvent) => {
    ev.preventDefault();
    setErro(null);
    if (nova !== repete) { setErro('As duas senhas novas não são iguais'); return; }
    setEnviando(true);
    try {
      await trocar(atual, nova);
      aoTrocou();
    } catch (e) { setErro((e as Error).message); }
    finally { setEnviando(false); }
  };

  return (
    <Moldura titulo="Trocar a senha" subtitulo={obrigatoria ? 'Por segurança, troque a senha provisória antes de continuar.' : 'Escolha uma nova senha.'}>
      <form onSubmit={enviar} className="grid gap-4">
        <Erro texto={erro} />
        <Field rotulo="Senha atual" obrigatorio>
          {(p) => <Input {...p} type="password" autoComplete="current-password" value={atual} onChange={(e) => setAtual(e.target.value)} required autoFocus />}
        </Field>
        <Field rotulo="Nova senha" obrigatorio>
          {(p) => <Input {...p} type="password" autoComplete="new-password" value={nova} onChange={(e) => setNova(e.target.value)} required />}
        </Field>
        <Field rotulo="Repita a nova senha" obrigatorio>
          {(p) => <Input {...p} type="password" autoComplete="new-password" value={repete} onChange={(e) => setRepete(e.target.value)} required />}
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" carregando={enviando}><ShieldCheck aria-hidden />Salvar a senha</Button>
          <Button type="button" variant="ghost" onClick={aoCancelar}>{obrigatoria ? 'Sair' : 'Cancelar'}</Button>
        </div>
      </form>
    </Moldura>
  );
}

export function TelaAbrindo() {
  const acordando = useAcordando(true);
  return (
    <div className="app-aurora grid min-h-dvh place-items-center" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-4 text-center">
        <Marca compacta />
        <p className="text-sm text-ink-2">{acordando ? 'O servidor está acordando. Isso pode levar até um minuto.' : 'Abrindo o LigaSystem…'}</p>
      </div>
    </div>
  );
}

export function TelaFalha({ texto, aoTentar, aoSair }: { texto: string; aoTentar: () => void; aoSair: () => void }) {
  return (
    <Moldura titulo="Não deu para abrir agora" subtitulo="A sessão continua guardada nesta aba.">
      <div className="grid gap-4">
        <Erro texto={texto} />
        <div className="flex flex-wrap gap-2">
          <Button onClick={aoTentar}><RefreshCw aria-hidden />Tentar de novo</Button>
          <Button variant="ghost" onClick={aoSair}>Sair</Button>
        </div>
      </div>
    </Moldura>
  );
}
