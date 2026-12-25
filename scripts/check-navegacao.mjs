// Confere a fonte única da navegação (public/navegacao.js, ADR-480) contra as telas de public/index.html:
// toda tela tem lugar no menu, toda entrada aponta para uma tela que existe, e os planos e perfis são válidos.
import { readFileSync } from 'node:fs';
import { MODULOS, PLANOS, SECOES, PERFIS, RODA, RELACOES, entradas } from '../public/navegacao.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const abas = new Set([...html.matchAll(/<button data-tab="(\w+)"/g)].map((m) => m[1]));
const INTERNAS = new Set(['modulo', 'naocontratado', 'historicoag', 'fichapac']);
const lista = entradas();
const mapeadas = new Set(lista.map((e) => e.tab));
const erros = [];
for (const t of abas) if (!INTERNAS.has(t) && !mapeadas.has(t)) erros.push(`tela sem lugar na navegação: ${t}`);
for (const e of lista) if (!abas.has(e.tab)) erros.push(`entrada ${e.id} aponta para tela inexistente: ${e.tab}`);
const planos = new Set(PLANOS.map((p) => p.id)), secoes = new Set(SECOES.map((s) => s.id)), mods = new Set(MODULOS.map((m) => m.id));
for (const e of lista) if (!planos.has(e.plano)) erros.push(`plano inválido em ${e.id}: ${e.plano}`);
for (const m of MODULOS) if (!secoes.has(m.secao)) erros.push(`seção inválida em ${m.id}: ${m.secao}`);
for (const p of PERFIS) for (const id of p.modulos ?? []) if (!mods.has(id)) erros.push(`perfil ${p.id} cita módulo inexistente: ${id}`);
for (const g of RELACOES) for (const t of g) if (!abas.has(t)) erros.push(`relação cita tela inexistente: ${t}`);
const repetidas = lista.filter((e) => !e.principal).map((e) => e.tab).filter((t, i, a) => a.indexOf(t) !== i);
if (repetidas.length) erros.push(`tela filha em mais de um lugar: ${[...new Set(repetidas)].join(', ')}`);
if (RODA.length !== 11) erros.push(`a roda deve ter 11 módulos (tem ${RODA.length})`);
if (erros.length) { console.log(`navegação: FALHOU\n  ${erros.join('\n  ')}`); process.exit(1); }
console.log(`navegação: ok (${abas.size} telas, ${lista.length} entradas, ${MODULOS.length} módulos, ${RODA.length} na roda)`);
