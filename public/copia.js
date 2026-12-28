// Croft — formato do arquivo da cópia de segurança (ADR-696). Usado pelo navegador (gerar e testar) e por scripts/copia.mjs (abrir e restaurar).
// Arquivo: uma linha JSON (cabeçalho) e blocos [tamanho u32][iv 12][AES-256-GCM(gzip(texto))]. O último bloco é o resumo.
// Cada bloco autentica a sua posição e se é o último: arquivo cortado, trocado de ordem ou alterado não abre.
const te = new TextEncoder(), td = new TextDecoder();
export const VERSAO = 1, ITERACOES = 600_000;
const b64 = (u) => btoa(String.fromCharCode(...u)), deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const passar = async (dados, fluxo) => new Uint8Array(await new Response(new Blob([dados]).stream().pipeThrough(fluxo)).arrayBuffer());
async function chaveDe(senha, sal, iteracoes) {
  const base = await crypto.subtle.importKey('raw', te.encode(senha.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iteracoes }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const aad = (cab, n, fim) => te.encode(`${cab}|${n}|${fim ? 'fim' : 'bloco'}`);

/** Escreve o arquivo: `bloco(texto)` quantas vezes for preciso e `fechar(resumo)`. `gravar` recebe os pedaços em ordem. */
export async function escritor(senha, info, gravar) {
  const sal = crypto.getRandomValues(new Uint8Array(16)), cab = JSON.stringify({ croft: 'copia', versao: VERSAO, iteracoes: ITERACOES, sal: b64(sal), ...info });
  const chave = await chaveDe(senha, sal, ITERACOES);
  let n = 0;
  await gravar(te.encode(`${cab}\n`));
  const por = async (texto, fim) => {
    const iv = crypto.getRandomValues(new Uint8Array(12)), claro = await passar(te.encode(texto), new CompressionStream('gzip'));
    const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(cab, n++, fim) }, chave, claro));
    const t = new Uint8Array(4); new DataView(t.buffer).setUint32(0, c.length);
    await gravar(t); await gravar(iv); await gravar(c);
  };
  return { bloco: (texto) => por(texto, false), fechar: (resumo) => por(JSON.stringify(resumo), true) };
}

/** Lê um Blob (ou File): chama `bloco(texto)` para cada parte e devolve { info, resumo }. Falha se a senha não abre ou se falta um pedaço. */
export async function ler(arquivo, senha, bloco, progresso) {
  const ini = new Uint8Array(await arquivo.slice(0, 4096).arrayBuffer()), nl = ini.indexOf(10);
  let info = null;
  try { info = JSON.parse(td.decode(ini.subarray(0, Math.max(nl, 0)))); } catch { /* não é uma cópia */ }
  if (info?.croft !== 'copia') throw new Error('Este arquivo não é uma cópia de segurança do Croft.');
  if (info.versao !== VERSAO) throw new Error('Esta cópia é de outra versão do sistema.');
  if (!(info.iteracoes >= 100_000 && info.iteracoes <= 5_000_000)) throw new Error('O cabeçalho da cópia está danificado.');
  const cab = td.decode(ini.subarray(0, nl)), chave = await chaveDe(senha, deB64(info.sal), info.iteracoes);
  let p = nl + 1;
  for (let n = 0; ; n++) {
    if (p + 16 > arquivo.size) throw new Error('O arquivo está incompleto: falta o final.');
    const h = new Uint8Array(await arquivo.slice(p, p + 16).arrayBuffer()), t = new DataView(h.buffer).getUint32(0), fim = p + 16 + t === arquivo.size;
    const c = await arquivo.slice(p + 16, p + 16 + t).arrayBuffer();
    let claro;
    try { claro = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: h.subarray(4), additionalData: aad(cab, n, fim) }, chave, c)); }
    catch { throw new Error(n === 0 ? 'A senha não abre esta cópia (ou o arquivo foi alterado).' : 'O arquivo está danificado ou incompleto.'); }
    const texto = td.decode(await passar(claro, new DecompressionStream('gzip')));
    p += 16 + t; progresso?.(p, arquivo.size);
    if (fim) return { info, resumo: JSON.parse(texto) };
    await bloco(texto);
  }
}
/** Confere a cópia inteira: abre cada bloco e compara as linhas de cada tabela com o resumo. */
export async function testar(arquivo, senha, progresso) {
  const n = {}; let linhas = 0;
  const { info, resumo } = await ler(arquivo, senha, (t) => { for (const l of t.split('\n')) if (l) { const k = l.slice(0, l.indexOf('\t')); JSON.parse(l.slice(k.length + 1)); n[k] = (n[k] ?? 0) + 1; linhas++; } }, progresso);
  const faltam = Object.keys({ ...n, ...resumo.tabelas }).filter((k) => (n[k] ?? 0) !== (resumo.tabelas[k] ?? 0));
  if (faltam.length) throw new Error(`A cópia não confere com o resumo em: ${faltam.slice(0, 5).join(', ')}.`);
  return { info, resumo, linhas, tabelas: Object.keys(n).length };
}
