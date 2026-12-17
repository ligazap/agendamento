import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { Shell } from './shell';
import { renderComProvedores } from '@/test/render';
import { pode } from '@/app/papeis';

const montar = (papel: 'recepcao' | 'farmacia' | 'admin') =>
  renderComProvedores(
    <Routes>
      <Route element={<Shell usuario={{ nome: 'Ana Teste', papel, tenant: 'Hospital Teste' }} />}>
        <Route index element={<p>conteudo</p>} />
      </Route>
    </Routes>,
  );

describe('Shell', () => {
  it('mostra o usuário e o papel no menu', () => {
    montar('recepcao');
    expect(screen.getAllByText('Ana Teste')[0]).toBeInTheDocument();
    expect(screen.getAllByText(/Recepção · Hospital Teste/)[0]).toBeInTheDocument();
  });

  it('Ctrl+K abre a busca com as telas do sistema atual que o papel pode ver', async () => {
    const u = userEvent.setup();
    montar('farmacia');
    await u.keyboard('{Control>}k{/Control}');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await u.keyboard('usuarios');
    // "Usuários" é só do admin no front atual
    expect(screen.queryByText('Usuários')).not.toBeInTheDocument();
  });

  it('admin vê as telas restritas na busca', async () => {
    const u = userEvent.setup();
    montar('admin');
    await u.keyboard('{Control>}k{/Control}');
    await u.keyboard('usuarios');
    expect(await screen.findByText('Usuários')).toBeInTheDocument();
  });
});

describe('pode', () => {
  it('segue o allow() da API: admin passa em tudo', () => {
    expect(pode('admin', ['recepcao'])).toBe(true);
    expect(pode('farmacia', ['recepcao'])).toBe(false);
    expect(pode('farmacia', undefined)).toBe(true);
    expect(pode(undefined, undefined)).toBe(false);
  });
});
