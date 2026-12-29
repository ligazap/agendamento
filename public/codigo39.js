// Croft — Código 39: desenha (pulseira e etiquetas, ADR-539) e lê pela câmera onde o navegador não tem leitor próprio (iPhone, Firefox; ADR-701).
export const C39 = { 0: 'nnnwwnwnn', 1: 'wnnwnnnnw', 2: 'nnwwnnnnw', 3: 'wnwwnnnnn', 4: 'nnnwwnnnw', 5: 'wnnwwnnnn', 6: 'nnwwwnnnn', 7: 'nnnwnnwnw', 8: 'wnnwnnwnn', 9: 'nnwwnnwnn',
  A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn',
  K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn',
  U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '*': 'nwnnwnwnn' };
const DE = new Map(Object.entries(C39).map(([c, p]) => [p, c]));

export function codigo39(txt, alto = 40) {
  const t = `*${String(txt).toUpperCase().replace(/[^0-9A-Z. -]/g, '')}*`;
  let x = 0, barras = '';
  for (const ch of t) {
    [...C39[ch]].forEach((w, i) => { const l = w === 'w' ? 3 : 1; if (i % 2 === 0) barras += `<rect x="${x}" y="0" width="${l}" height="${alto}"/>`; x += l; });
    x += 1;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x} ${alto}" width="${x * 1.2}" height="${alto}" role="img" aria-label="${t.slice(1, -1)}">${barras}</svg>`;
}

/** Larguras alternadas (barra, espaço, barra…) de uma linha de cinzas; o corte entre claro e escuro acompanha a luz de cada trecho. */
function larguras(g) {
  const n = g.length, bloco = Math.max(8, Math.round(n / 40)), q = Math.ceil(n / bloco), mi = [], ma = [];
  for (let b = 0; b < q; b++) { let a = 255, z = 0; for (let i = b * bloco; i < Math.min(n, (b + 1) * bloco); i++) { if (g[i] < a) a = g[i]; if (g[i] > z) z = g[i]; } mi.push(a); ma.push(z); }
  const out = []; let ini = 0, escuro = false, dentro = false;
  for (let i = 0; i < n; i++) {
    const b = Math.floor(i / bloco), a = Math.min(mi[b], mi[b - 1] ?? 255, mi[b + 1] ?? 255), z = Math.max(ma[b], ma[b - 1] ?? 0, ma[b + 1] ?? 0);
    const agora = z - a >= 40 && g[i] < (a + z) / 2;
    if (agora !== escuro) { if (dentro) out.push(i - ini); dentro = true; ini = i; escuro = agora; }
  }
  if (dentro && escuro) out.push(n - ini);
  return out;   // começa e termina em barra
}
function letra(r, i) {
  const nove = r.slice(i, i + 9); if (nove.length < 9) return null;
  const o = [...nove].sort((a, b) => b - a);
  if (o[2] < o[3] * 1.35 || o[0] > o[8] * 7) return null;            // três largas bem separadas das seis finas
  const corte = (o[2] + o[3]) / 2, c = DE.get(nove.map((x) => (x > corte ? 'w' : 'n')).join(''));
  return c ? { c, total: nove.reduce((s, x) => s + x, 0) } : null;
}
function decodificar(r) {
  for (let i = 0; i + 29 <= r.length; i += 2) {
    const a = letra(r, i); if (a?.c !== '*') continue;
    let txt = '', j = i + 10, l = a;
    for (;;) {
      const p = letra(r, j); if (!p || Math.abs(p.total - l.total) > l.total * 0.25 || r[j - 1] > p.total * 0.4) break;
      if (p.c === '*') { if (txt.length >= 3) return txt; break; }
      txt += p.c; j += 10; l = p;
    }
  }
  return null;
}
/** Lê um Código 39 na imagem (ImageData). Só aceita quando duas linhas diferentes dão o mesmo texto. */
export function lerCodigo39({ data, width, height }) {
  const vistos = new Set();
  for (let k = 0; k < 24; k++) {
    const y = Math.round(height * (0.5 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.03)); if (y < 0 || y >= height) continue;
    const g = new Uint8Array(width);
    for (let x = 0, p = y * width * 4; x < width; x++, p += 4) g[x] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    const r = larguras(g), t = decodificar(r) ?? decodificar(r.reverse());   // de cabeça para baixo também
    if (t) { if (vistos.has(t)) return t; vistos.add(t); }
  }
  return null;
}
