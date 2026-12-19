import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PreferenciasProvider } from '@/app/preferencias';
import { SessaoProvider, useSessao } from '@/app/sessao';
import { desviarSistemaAtual } from '@/app/legado';
import { ToastProvider } from '@/components/ui/toast';
import { Skeleton } from '@/components/ui/skeleton';
import { PaginaAgendamento } from '@/features/agendamento/pagina';
import type { Paciente } from '@/api/agendamento';
import '@/styles/index.css';

/**
 * Agendamento embutido no site principal (ADR-224): a aba "Novo agendamento" do front atual (public/) mostra esta página
 * num iframe da mesma origem, com o menu do site em volta. A sessão é a mesma (sessionStorage é da aba do navegador).
 * Encaixe e Jornada multidisciplinar pedem ao site, por postMessage, o formulário antigo na mesma aba.
 */
export const CHAVE_PACIENTE = 'lsAgendarPaciente';

/** Paciente escolhido no site ("Agendar" na lista de pacientes): vem pelo sessionStorage e é lido uma vez. */
function pacienteDoSite(): Paciente | null {
  try {
    const bruto = sessionStorage.getItem(CHAVE_PACIENTE);
    sessionStorage.removeItem(CHAVE_PACIENTE);
    const p = bruto ? JSON.parse(bruto) as Paciente : null;
    return p && typeof p.id === 'string' && typeof p.nome === 'string' ? p : null;
  } catch { return null; }
}

function avisarSite(tipo: string, dados: Record<string, unknown> = {}) {
  if (window.parent !== window) window.parent.postMessage({ tipo, ...dados }, window.location.origin);
}

function Conteudo() {
  const sessao = useSessao();
  const [paciente] = useState(pacienteDoSite);
  if (sessao.estado === 'pronto') {
    return (
      <MemoryRouter initialEntries={[{ pathname: '/agendamento', state: paciente ? { paciente } : null }]}>
        <main className="mx-auto max-w-[1600px] p-pad"><PaginaAgendamento /></main>
      </MemoryRouter>
    );
  }
  if (sessao.estado === 'carregando') {
    return <div className="space-y-3 p-pad" aria-busy="true"><Skeleton className="h-10 w-72" /><Skeleton className="h-40 w-full" /></div>;
  }
  return (
    <div role="alert" className="m-pad rounded-lg border border-line bg-surface p-pad text-ink-2">
      Sua sessão terminou. Recarregue a página e entre de novo para agendar.
    </div>
  );
}

export function Embutido() {
  const [cliente] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } },
  }));
  return (
    <QueryClientProvider client={cliente}>
      <PreferenciasProvider>
        <ToastProvider>
          <SessaoProvider>
            <Conteudo />
          </SessaoProvider>
        </ToastProvider>
      </PreferenciasProvider>
    </QueryClientProvider>
  );
}

const raiz = document.getElementById('root');
if (raiz) {
  desviarSistemaAtual((tab) => avisarSite('liga:tela-antiga', { tab: tab ?? 'novo' }));
  createRoot(raiz).render(<StrictMode><Embutido /></StrictMode>);
}
