import { afterEach, describe, expect, it, vi } from 'vitest';
import { abrirNoSistemaAtual, desviarSistemaAtual } from './legado';

describe('abrirNoSistemaAtual', () => {
  afterEach(() => { desviarSistemaAtual(null); sessionStorage.clear(); });

  it('dentro do site (agendamento embutido), pede a tela ao site e não sai da página', () => {
    const pedido = vi.fn();
    desviarSistemaAtual(pedido);
    abrirNoSistemaAtual('novo');
    expect(pedido).toHaveBeenCalledWith('novo');
    expect(sessionStorage.getItem('lsTab')).toBeNull();
  });
});
