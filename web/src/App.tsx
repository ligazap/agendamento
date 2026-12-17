import { useState } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { PreferenciasProvider } from '@/app/preferencias';
import { ToastProvider } from '@/components/ui/toast';
import { Shell, type UsuarioShell } from '@/components/layout/shell';
import { PaginaInicio } from '@/pages/inicio';
import '@/styles/index.css';

// Até o login entrar (próximo PR), o app abre com um usuário de visualização.
const USUARIO_VISUALIZACAO: UsuarioShell = { nome: 'Visualização', papel: 'admin', tenant: 'LigaSystem' };

export function App() {
  const [router] = useState(() => createBrowserRouter([
    {
      element: <Shell usuario={USUARIO_VISUALIZACAO} />,
      children: [
        { index: true, element: <PaginaInicio nome={USUARIO_VISUALIZACAO.nome} /> },
        { path: 'design', lazy: () => import('@/pages/design').then((m) => ({ Component: m.PaginaDesign })) },
      ],
    },
  ], { basename: '/app' }));
  return (
    <PreferenciasProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </PreferenciasProvider>
  );
}
