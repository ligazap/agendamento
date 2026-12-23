// Liga System — ícones de traço (24×24), sem biblioteca externa. Usados no menu lateral (menu.js) e no mapa da tela inicial (hub.js).
// Ícone só para as áreas e ações do rodapé: as ~190 telas e os submódulos ficam só com texto (ver ADR-220).
export const ICONES = {
  coracao: 'M12 20s-7-4.4-9.2-8.8A5 5 0 0 1 12 6.3a5 5 0 0 1 9.2 4.9C19 15.6 12 20 12 20z M7 12h2.5l1.5-2.5 2 5 1.5-2.5H17',
  microscopio: 'M9 3h6 M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3 M7.6 15h8.8',
  cama: 'M3 6v14 M3 15h18v5 M21 15v-2a3 3 0 0 0-3-3h-7v5 M7 12.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  escudo: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M9 12l2 2 4-4',
  caixa: 'M3 7.5l9-4.5 9 4.5v9l-9 4.5-9-4.5z M3 7.5l9 4.5 9-4.5 M12 12v9',
  recibo: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6 M9 16h4',
  moedas: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.7 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5 M12 6.5V8 M12 16v1.5',
  balanca: 'M12 3v18 M7 21h10 M5 7h14 M5 7l-3 6a3 3 0 0 0 6 0z M19 7l-3 6a3 3 0 0 0 6 0z',
  grafico: 'M4 4v16h16 M8 16v-4 M12 16V8 M16 16v-6 M20 16v-9',
  agenda: 'M4 6h16v14H4z M4 10h16 M8 3v4 M16 3v4 M8 14h3 M13 14h3 M8 17h3',
  fita: 'M12 3a3.5 3.5 0 0 0-3.5 3.5c0 2.6 2.2 5.4 5.5 9.5l2.5 5 M12 3a3.5 3.5 0 0 1 3.5 3.5c0 2.6-2.2 5.4-5.5 9.5L7.5 21',
  ajustes: 'M4 7h9 M19 7h1 M16 7m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M4 17h1 M11 17h9 M8 17m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  engrenagem: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M12 2v4 M12 18v4 M2 12h4 M18 12h4 M4.9 4.9l2.9 2.9 M16.2 16.2l2.9 2.9 M4.9 19.1l2.9-2.9 M16.2 7.8l2.9-2.9',
  grade: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  casa: 'M3 11l9-7 9 7 M5 10v10h14V10 M10 20v-6h4v6',
  chave: 'M7 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M11 12h10 M18 12v3 M21 12v2',
  sair: 'M9 4H5v16h4 M14 8l4 4-4 4 M18 12H9',
  cruz: 'M12 6v12 M6 12h12',
  // Meu dia, favoritos e tema (ADR-349)
  conversa: 'M4 5h16v11H9l-5 4z M8 9h8 M8 12h5',
  relogio: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 7v5l3 2',
  alerta: 'M12 3l10 18H2z M12 10v5 M12 18v.01',
  pessoa: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M4 21c1-4 4.5-6 8-6s7 2 8 6',
  fila: 'M5 6h14 M5 12h14 M5 18h9 M18 16l2 2-2 2',
  documento: 'M6 3h9l4 4v14H6z M14 3v5h5 M9 13h7 M9 17h5',
  moeda: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M9 15c.6.9 1.6 1.4 3 1.4 1.8 0 3-.8 3-2.1s-1.3-1.8-3-2.2-3-.9-3-2.2 1.2-2.1 3-2.1c1.3 0 2.3.5 2.8 1.3 M12 5.5v1.6 M12 16.4V18',
  estrela: 'M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.7l6.2-.9z',
  lua: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  sol: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M2 12h2 M20 12h2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  historico: 'M3 12a9 9 0 1 0 3-6.7 M3 4v5h5 M12 8v4l3 2',
  pulso: 'M3 12h4l2-6 4 12 2-6h6',
  lupa: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4.2-4.2',
  teclado: 'M3 7h18v10H3z M7 11h.01 M11 11h.01 M15 11h.01 M8 14h8',
  impressora: 'M7 8V3h10v5 M5 8h14a2 2 0 0 1 2 2v6h-4 M7 16H3v-6a2 2 0 0 1 2-2 M7 13h10v8H7z',
  cadeado: 'M6 11h12v10H6z M8 11V7a4 4 0 0 1 8 0v4',
  sinal: 'M2 9a15 15 0 0 1 20 0 M5 12.5a10 10 0 0 1 14 0 M8.5 16a5 5 0 0 1 7 0 M12 19.5h.01',
  microfone: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z M5 11a7 7 0 0 0 14 0 M12 18v3',
  codigo: 'M4 6v12 M7 6v12 M10 6v12 M14 6v12 M16 6v12 M20 6v12',
  baixar: 'M12 4v11 M7 10l5 5 5-5 M5 20h14',
  tv: 'M3 5h18v12H3z M8 21h8 M12 17v4',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
};

/** SVG decorativo (aria-hidden): o texto ao lado é que dá o nome. Cor = currentColor. */
export const icone = (k, cls = 'ico') =>
  `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${ICONES[k] ?? ICONES.cruz}"/></svg>`;
