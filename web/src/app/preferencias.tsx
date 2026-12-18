import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Tema = 'claro' | 'escuro' | 'sistema';
export type Densidade = 'confortavel' | 'compacta';
interface Prefs {
  tema: Tema; densidade: Densidade; setTema: (t: Tema) => void; setDensidade: (d: Densidade) => void; escuroAtivo: boolean;
  menuRecolhido: boolean; setMenuRecolhido: (v: boolean) => void;
}

const Ctx = createContext<Prefs | null>(null);
const ler = <T extends string>(k: string, padrao: T, validos: readonly T[]): T => {
  try { const v = localStorage.getItem(k) as T | null; return v && validos.includes(v) ? v : padrao; } catch { return padrao; }
};

/** Tema (claro, escuro ou o do sistema), densidade (compacta para telas densas) e o menu lateral recolhido, guardados neste navegador. */
export function PreferenciasProvider({ children }: { children: ReactNode }) {
  const [tema, setTemaS] = useState<Tema>(() => ler('lsTema', 'sistema', ['claro', 'escuro', 'sistema'] as const));
  const [densidade, setDensS] = useState<Densidade>(() => ler('lsDensidade', 'confortavel', ['confortavel', 'compacta'] as const));
  const [menuRecolhido, setMenuS] = useState(() => ler('lsMenu', 'aberto', ['aberto', 'recolhido'] as const) === 'recolhido');
  const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const [sistemaEscuro, setSistemaEscuro] = useState(() => !!mq?.matches);

  useEffect(() => {
    if (!mq) return;
    const f = (e: MediaQueryListEvent) => setSistemaEscuro(e.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, [mq]);

  const escuroAtivo = tema === 'escuro' || (tema === 'sistema' && sistemaEscuro);
  useEffect(() => {
    document.documentElement.dataset.theme = escuroAtivo ? 'dark' : 'light';
    document.documentElement.dataset.density = densidade === 'compacta' ? 'compact' : 'comfortable';
  }, [escuroAtivo, densidade]);

  const setTema = useCallback((t: Tema) => { setTemaS(t); try { localStorage.setItem('lsTema', t); } catch { /* sem armazenamento */ } }, []);
  const setDensidade = useCallback((d: Densidade) => { setDensS(d); try { localStorage.setItem('lsDensidade', d); } catch { /* idem */ } }, []);
  const setMenuRecolhido = useCallback((v: boolean) => { setMenuS(v); try { localStorage.setItem('lsMenu', v ? 'recolhido' : 'aberto'); } catch { /* idem */ } }, []);
  const v = useMemo(() => ({ tema, densidade, setTema, setDensidade, escuroAtivo, menuRecolhido, setMenuRecolhido }),
    [tema, densidade, setTema, setDensidade, escuroAtivo, menuRecolhido, setMenuRecolhido]);
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}

export function usePreferencias() {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePreferencias fora do PreferenciasProvider');
  return c;
}
