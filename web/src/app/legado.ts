/** Abre uma tela no front atual (public/), na mesma aba: ele restaura a aba salva em `lsTab` ao carregar. */
export function abrirNoSistemaAtual(tab?: string) {
  if (tab) sessionStorage.setItem('lsTab', tab);
  window.location.assign('/');
}
