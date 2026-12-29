/** Código 39 em SVG para as etiquetas geradas no servidor (o mesmo padrão da pulseira, ADR-539): letras, números, hífen e ponto. */
const C39: Record<string, string> = { 0: 'nnnwwnwnn', 1: 'wnnwnnnnw', 2: 'nnwwnnnnw', 3: 'wnwwnnnnn', 4: 'nnnwwnnnw', 5: 'wnnwwnnnn', 6: 'nnwwwnnnn', 7: 'nnnwnnwnw', 8: 'wnnwnnwnn', 9: 'nnwwnnwnn',
  A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn',
  K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn',
  U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '*': 'nwnnwnwnn' };
/** `largura` em mm: a barra fina sai com largura ÷ módulos; o fundo branco e a margem de silêncio vão juntos. */
export function codigo39(texto: string, larguraMm: number, alturaMm: number) {
  const t = `*${texto.toUpperCase().replace(/[^0-9A-Z. -]/g, '')}*`;
  let x = 10, d = '';
  for (const ch of t) {
    [...C39[ch]].forEach((w, i) => { const l = w === 'w' ? 3 : 1; if (i % 2 === 0) d += `M${x} 0h${l}v10h-${l}z`; x += l; });
    x += 1;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x + 9} 10" preserveAspectRatio="none" style="width:${larguraMm}mm;height:${alturaMm}mm;display:block" shape-rendering="crispEdges" role="img" aria-label="${t.slice(1, -1)}"><path d="${d}"/></svg>`;
}
