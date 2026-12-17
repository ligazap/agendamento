import type { ReactElement, ReactNode } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { PreferenciasProvider } from '@/app/preferencias';
import { ToastProvider } from '@/components/ui/toast';

export function Provedores({ children, rota = '/' }: { children: ReactNode; rota?: string }) {
  return (
    <PreferenciasProvider>
      <ToastProvider>
        <MemoryRouter initialEntries={[rota]}>{children}</MemoryRouter>
      </ToastProvider>
    </PreferenciasProvider>
  );
}

export const renderComProvedores = (ui: ReactElement, rota = '/') => render(<Provedores rota={rota}>{ui}</Provedores>);
