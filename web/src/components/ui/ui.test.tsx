import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ColumnDef } from '@tanstack/react-table';
import { StatusBadge } from './badge';
import { DataTable } from './data-table';
import { statusDe } from '@/lib/status';

describe('StatusBadge', () => {
  it('mostra o texto e um ícone (nunca só a cor)', () => {
    const { container } = render(<StatusBadge status="em_atendimento" />);
    expect(screen.getByText('Em atendimento')).toBeInTheDocument();
    expect(container.querySelector('svg')).not.toBeNull();
  });
  it('status desconhecido vira texto legível', () => {
    expect(statusDe('aguardando_pagamento').rotulo).toBe('Aguardando pagamento');
  });
});

describe('DataTable', () => {
  interface L { nome: string; tipo: string }
  const dados: L[] = [{ nome: 'Beta', tipo: 'Exame' }, { nome: 'Alfa', tipo: 'Consulta' }, { nome: 'Gama', tipo: 'Consulta' }];
  const colunas: ColumnDef<L, unknown>[] = [{ accessorKey: 'nome', header: 'Nome' }, { accessorKey: 'tipo', header: 'Tipo', meta: { filtro: true } }];
  const nomes = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0]!.textContent);

  it('ordena ao clicar no título e filtra pelo TODOS', async () => {
    const u = userEvent.setup();
    render(<DataTable rotulo="t" colunas={colunas} dados={dados} />);
    await u.click(screen.getByRole('button', { name: /Nome/ }));
    expect(nomes()).toEqual(['Alfa', 'Beta', 'Gama']);
    await u.selectOptions(screen.getByRole('combobox', { name: 'Filtrar tipo' }), 'Consulta');
    expect(nomes()).toEqual(['Alfa', 'Gama']);
  });

  it('linha clicável abre com Enter', async () => {
    const u = userEvent.setup();
    const fn = vi.fn();
    render(<DataTable rotulo="t" colunas={colunas} dados={dados} aoClicarLinha={fn} />);
    screen.getAllByRole('row')[1]!.focus();
    await u.keyboard('{Enter}');
    expect(fn).toHaveBeenCalledWith(dados[0]);
  });
});
