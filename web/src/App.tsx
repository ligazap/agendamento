import { useState } from 'react';
import { createBrowserRouter, Outlet, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PreferenciasProvider } from '@/app/preferencias';
import { SessaoProvider, useSessao, useMe } from '@/app/sessao';
import { ToastProvider, useAviso } from '@/components/ui/toast';
import { Shell } from '@/components/layout/shell';
import { PaginaInicio } from '@/pages/inicio';
import { ComPermissao, SemAcesso } from '@/pages/sem-acesso';
import { TelaAbrindo, TelaFalha, TelaLogin, TelaTrocaSenha } from '@/pages/entrada';
import '@/styles/index.css';

/** Telas por papel. As permissões seguem as da API (admin passa em tudo). */
function criarRotas(aoTrocarSenha: () => void) {
  return createBrowserRouter([
    {
      element: <AppLogado aoTrocarSenha={aoTrocarSenha} />,
      children: [
        { index: true, element: <PaginaInicio /> },
        // Telas com permissão: o guarda fica numa rota-pai, igual para todas.
        {
          element: <ComPermissao papeis={['admin']}><Outlet /></ComPermissao>,
          children: [{ path: 'design', lazy: () => import('@/pages/design').then((m) => ({ Component: m.PaginaDesign })) }],
        },
        {
          element: <ComPermissao papeis={['recepcao']}><Outlet /></ComPermissao>,
          children: [{ path: 'agendamento', lazy: () => import('@/features/agendamento/pagina').then((m) => ({ Component: m.PaginaAgendamento })) }],
        },
        // Agenda do dia: todos os perfis da equipe (as ações de cada linha seguem o perfil).
        { path: 'agenda', lazy: () => import('@/features/agenda/pagina').then((m) => ({ Component: m.PaginaAgenda })) },
        // Pacientes: toda a equipe busca e vê o histórico; cadastrar, editar e agendar ficam com a recepção.
        { path: 'pacientes', lazy: () => import('@/features/pacientes/pagina').then((m) => ({ Component: m.PaginaPacientes })) },
        // Histórico de agendamento do paciente: abre numa guia própria (botões Histórico do agendamento e de Pacientes).
        { path: 'pacientes/:id/historico-agendamentos', lazy: () => import('@/features/historico/pagina').then((m) => ({ Component: m.PaginaHistorico })) },
        { path: 'fila', lazy: () => import('@/features/fila/pagina').then((m) => ({ Component: m.PaginaFila })) },
        { path: 'espera', lazy: () => import('@/features/espera/pagina').then((m) => ({ Component: m.PaginaEspera })) },
        { path: '*', element: <SemAcesso /> },
      ],
    },
  ], { basename: '/app' });
}

function AppLogado({ aoTrocarSenha }: { aoTrocarSenha: () => void }) {
  const me = useMe();
  const { sair } = useSessao();
  return (
    <Shell
      usuario={{ nome: me.tipo_acesso === 'usuario' ? me.nome : `chave: ${me.nome}`, papel: me.papel, tenant: me.tenant }}
      aoSair={() => void sair()}
      aoTrocarSenha={me.tipo_acesso === 'usuario' ? aoTrocarSenha : undefined}
    />
  );
}

function Raiz() {
  const sessao = useSessao();
  const aviso = useAviso();
  const [trocando, setTrocando] = useState(false);
  const [router] = useState(() => criarRotas(() => setTrocando(true)));

  switch (sessao.estado) {
    case 'sem-sessao': return <TelaLogin />;
    case 'carregando': return <TelaAbrindo />;
    case 'falha': return <TelaFalha texto={sessao.falha ?? ''} aoTentar={sessao.tentarDeNovo} aoSair={() => void sessao.sair()} />;
    case 'troca-senha': return <TelaTrocaSenha obrigatoria aoCancelar={() => void sessao.sair()} aoTrocou={() => aviso('Senha alterada', { tipo: 'ok' })} />;
    case 'pronto':
      if (trocando) return <TelaTrocaSenha obrigatoria={false} aoCancelar={() => setTrocando(false)} aoTrocou={() => { setTrocando(false); aviso('Senha alterada', { tipo: 'ok' }); }} />;
      return <RouterProvider router={router} />;
  }
}

export function App() {
  const [cliente] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } },
  }));
  return (
    <QueryClientProvider client={cliente}>
      <PreferenciasProvider>
        <ToastProvider>
          <SessaoProvider>
            <Raiz />
          </SessaoProvider>
        </ToastProvider>
      </PreferenciasProvider>
    </QueryClientProvider>
  );
}
