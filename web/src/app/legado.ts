let desvio: ((tab?: string) => void) | null = null;

/** Dentro do site principal (agendamento embutido), "abrir no sistema atual" vira um pedido ao site, sem sair da página. */
export function desviarSistemaAtual(f: ((tab?: string) => void) | null) { desvio = f; }

/** Abre uma tela no front atual (public/), na mesma aba: ele restaura a aba salva em `lsTab` ao carregar. */
export function abrirNoSistemaAtual(tab?: string) {
  if (desvio) return desvio(tab);
  if (tab) sessionStorage.setItem('lsTab', tab);
  window.location.assign('/');
}
