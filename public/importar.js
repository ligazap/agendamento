// Croft — importar pacientes e agenda por planilha (ADR-693). O arquivo é lido aqui, no navegador: CSV ou Excel (.xlsx), sem biblioteca.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const dataBR = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d ?? '') ? d.split('-').reverse().join('/') : d ?? '');
let G = null, modelo = null, maxLinhas = 2000, atual = null, rodando = false;

// ------------------------------------------------------------------ leitura do arquivo
export function lerCsv(texto) {
  const t = texto.replace(/^\ufeff/, ''), cab = t.slice(0, t.search(/[\r\n]|$/));
  const sep = [';', '\t', ','].map((s) => [s, cab.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const linhas = []; let l = [], c = '', aspas = false;
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (aspas) { if (x === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else aspas = false; } else c += x; }
    else if (x === '"' && !c) aspas = true;
    else if (x === sep) { l.push(c); c = ''; }
    else if (x === '\n' || x === '\r') { if (x === '\r' && t[i + 1] === '\n') i++; l.push(c); linhas.push(l); l = []; c = ''; }
    else c += x;
  }
  if (c || l.length) { l.push(c); linhas.push(l); }
  return linhas;
}
async function abrirZip(buf) {
  const v = new DataView(buf), u = new Uint8Array(buf);
  let f = buf.byteLength - 22;
  while (f >= 0 && v.getUint32(f, true) !== 0x06054b50) f--;
  if (f < 0) throw new Error('O arquivo não é uma planilha do Excel (.xlsx). Salve de novo como .xlsx ou .csv.');
  const arq = {}; let p = v.getUint32(f + 16, true);
  for (let n = v.getUint16(f + 10, true); n > 0; n--) {
    const tam = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true);
    arq[new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl))] = { metodo: v.getUint16(p + 10, true), tam, em: v.getUint32(p + 42, true) };
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async (nome) => {
    const a = arq[nome]; if (!a) return null;
    const ini = a.em + 30 + v.getUint16(a.em + 26, true) + v.getUint16(a.em + 28, true), bruto = u.subarray(ini, ini + a.tam);
    const txt = a.metodo === 0 ? new TextDecoder().decode(bruto) : await new Response(new Blob([bruto]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    return new DOMParser().parseFromString(txt, 'application/xml');
  };
}
const tags = (n, t) => [...n.getElementsByTagNameNS('*', t)];
const textoDe = (n) => tags(n, 't').filter((x) => x.parentNode.localName !== 'rPh').map((x) => x.textContent).join('');
export async function lerXlsx(buf) {
  const ler = await abrirZip(buf), wb = await ler('xl/workbook.xml'), rels = await ler('xl/_rels/workbook.xml.rels');
  if (!wb || !rels) throw new Error('O arquivo não é uma planilha do Excel (.xlsx). Salve de novo como .xlsx ou .csv.');
  const rid = [...tags(wb, 'sheet')[0].attributes].find((a) => a.localName === 'id' && a.name !== 'sheetId')?.value;
  const alvo = tags(rels, 'Relationship').find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target') ?? 'worksheets/sheet1.xml';
  const folha = await ler(alvo.startsWith('/') ? alvo.slice(1) : `xl/${alvo}`), ss = await ler('xl/sharedStrings.xml');
  const textos = ss ? tags(ss, 'si').map(textoDe) : [], linhas = [];
  let seq = 0;
  for (const r of tags(folha, 'row')) {
    seq = Number(r.getAttribute('r')) || seq + 1;
    const l = []; let col = -1;
    for (const c of tags(r, 'c')) {
      const ref = c.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
      col = ref ? [...ref].reduce((s, x) => s * 26 + x.charCodeAt(0) - 64, 0) - 1 : col + 1;
      const t = c.getAttribute('t'), v = tags(c, 'v')[0]?.textContent ?? '';
      l[col] = t === 's' ? textos[Number(v)] ?? '' : t === 'inlineStr' ? textoDe(c) : t === 'e' ? '' : /^-?\d(\.\d+)?E\+?\d+$/i.test(v) ? String(BigInt(Math.round(Number(v)))) : v;
    }
    linhas[seq - 1] = Array.from(l, (x) => x ?? '');
  }
  return Array.from(linhas, (l) => l ?? []);
}
export async function lerArquivo(arq) {
  if (arq.size > 5 * 1024 * 1024) throw new Error('O arquivo passa de 5 MB: divida a planilha.');
  const buf = await arq.arrayBuffer();
  if (/\.xls$/i.test(arq.name)) throw new Error('Formato antigo do Excel (.xls): salve como .xlsx ou .csv e envie de novo.');
  if (/\.xlsx$/i.test(arq.name)) return lerXlsx(buf);
  let t;
  try { t = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { t = new TextDecoder('windows-1252').decode(buf); }   // CSV salvo pelo Excel antigo
  return lerCsv(t);
}

// ------------------------------------------------------------------ telas
const SIT = { ok: 'Pronta', aviso: 'Conferir', erro: 'Com erro', duplicado: 'Já existe', importado: 'Importada', falhou: 'Não entrou', descartado: 'Deixada de fora' };
const TOM = { ok: 'tom-ok', importado: 'tom-ok', aviso: 'tom-atencao', erro: 'tom-alerta', falhou: 'tom-alerta', duplicado: 'tom-info', descartado: '' };
const LOTE = { conferido: 'aguardando a sua confirmação', importando: 'importação incompleta', concluido: 'concluída', cancelado: 'cancelada', vencido: 'vencida sem confirmação' };
const TIPO = { pacientes: 'Pacientes', agenda: 'Agenda' };
const marcados = new Set();

function resumoDados(l) {
  const d = l.dados; if (!d) return '';
  const x = atual.tipo === 'pacientes' ? [d.nome, d.nascimento && `nascimento ${dataBR(d.nascimento)}`, d.cpf && `CPF ${d.cpf}`] : [d.paciente, [dataBR(d.data), d.hora].filter(Boolean).join(' '), d.profissional, d.servico];
  return `<b>${esc(x[0] ?? '')}</b><div class="sub">${esc(x.slice(1).filter(Boolean).join(' · '))}</div>`;
}
function desenhar(r) {
  atual = r;
  const c = r.contagem, feitas = c.importado + c.falhou, total = feitas + c.ok + c.aviso, n = (k, rot) => (c[k] ? `<div><b>${c[k]}</b><span>${rot}</span></div>` : '');
  const aberto = r.situacao === 'conferido';
  $('#iplLote').innerHTML = `<div class="toolbar"><h3>${TIPO[r.tipo]}: ${esc(r.arquivo)} <span class="muted small">${LOTE[r.situacao]}</span></h3></div>
    <div class="ld-resumo">${n('ok', aberto ? 'prontas para importar' : 'ainda não importadas')}${n('aviso', 'parecidas com outro paciente')}${n('duplicado', 'já existem (ficam como estão)')}${n('erro', 'com erro (não entram)')}${
      n('importado', 'importadas')}${n('falhou', 'não entraram')}${n('descartado', 'deixadas de fora')}</div>
    ${r.colunas_ignoradas?.length ? `<p class="notice warn">Colunas que o sistema não usa: ${esc(r.colunas_ignoradas.join(', '))}</p>` : ''}
    ${r.erros_frequentes.length ? `<details${aberto ? ' open' : ''}><summary>O que corrigir na planilha</summary><ul>${r.erros_frequentes.map((e) => `<li>${esc(e.texto)} <b>(${e.n})</b></li>`).join('')}</ul></details>` : ''}
    ${r.situacao === 'importando' ? `<p><label>Importando: <span id="iplFeitas">${feitas} de ${total}</span> <progress id="iplProg" max="${total}" value="${feitas}"></progress></label>${rodando ? ' <span class="muted small">Mantenha esta tela aberta até terminar.</span>' : ''}</p>` : ''}
    <div class="actions">${aberto && (c.ok || c.aviso) ? '<button type="button" class="primary" id="iplConfirmar"></button>' : ''}${r.situacao === 'importando' && !rodando ? '<button type="button" class="primary" id="iplContinuar">Continuar a importação</button>' : ''}
      ${['conferido', 'importando'].includes(r.situacao) && !rodando ? `<button type="button" id="iplCancelar">${aberto ? 'Descartar esta planilha' : 'Parar por aqui'}</button>` : ''}</div>
    <div class="toolbar"><label class="inline">Mostrar <select id="iplFiltro"><option value="">todas as linhas</option>${Object.keys(SIT).filter((k) => c[k]).map((k) => `<option value="${k}">${SIT[k]} (${c[k]})</option>`).join('')}</select></label>
      ${aberto && c.aviso ? '<button type="button" id="iplTodosAv">Marcar todas as parecidas</button>' : ''}</div><div id="iplLinhas"></div>`;
  const botao = () => { const q = c.ok + marcados.size, b = $('#iplConfirmar'); if (b) { b.textContent = `Importar ${q} linha(s)`; b.disabled = !q; } };
  const linhas = (x) => {
    $('#iplLinhas').innerHTML = x.linhas.length ? G.table([['Linha', (l) => l.linha], ['Dados', resumoDados],
      ['Situação', (l) => `<span class="fp-alerta-chip ${TOM[l.situacao]}">${SIT[l.situacao]}</span>${l.mensagens.map((m) => `<div class="sub">${esc(m)}</div>`).join('')}`],
      ...(aberto && c.aviso ? [['Importar?', (l) => (l.situacao === 'aviso' ? `<label class="inline"><input type="checkbox" data-ipl-av="${l.linha}"${marcados.has(l.linha) ? ' checked' : ''}> É outra pessoa</label>` : '')]] : [])], x.linhas)
      + (x.linhas.length === x.por_pagina || x.pagina > 1 ? `<div class="actions"><button type="button" id="iplAnt"${x.pagina > 1 ? '' : ' disabled'}>Anteriores</button><span class="muted small">página ${x.pagina}</span><button type="button" id="iplProx"${x.linhas.length === x.por_pagina ? '' : ' disabled'}>Próximas</button></div>` : '')
      : '<p class="muted estado-vazio">Nenhuma linha.</p>';
    document.querySelectorAll('[data-ipl-av]').forEach((b) => b.onchange = () => { marcados[b.checked ? 'add' : 'delete'](Number(b.dataset.iplAv)); botao(); });
    for (const [id, d] of [['#iplAnt', -1], ['#iplProx', 1]]) if ($(id)) $(id).onclick = G.run(() => pagina(x.pagina + d));
  };
  const pagina = async (p) => linhas(await G.api('GET', `/imports/${r.id}?pagina=${p}${$('#iplFiltro').value ? `&situacao=${$('#iplFiltro').value}` : ''}`));
  linhas(r); botao();
  $('#iplFiltro').onchange = G.run(() => pagina(1));
  if ($('#iplTodosAv')) $('#iplTodosAv').onclick = G.run(async () => {
    for (let p = 1; ; p++) { const x = await G.api('GET', `/imports/${r.id}?situacao=aviso&pagina=${p}`); x.linhas.forEach((l) => marcados.add(l.linha)); if (x.linhas.length < x.por_pagina) break; }
    $('#iplFiltro').value = 'aviso'; await pagina(1); botao();
  });
  if ($('#iplConfirmar')) $('#iplConfirmar').onclick = G.run(async () => {
    const q = c.ok + marcados.size;
    if (!confirm(r.tipo === 'pacientes' ? `Cadastrar ${q} paciente(s)? Paciente cadastrado não se apaga: confira antes.` : `Marcar ${q} agendamento(s)? O paciente não recebe a mensagem de confirmação, mas os lembretes automáticos seguem as regras do hospital.`)) return;
    desenhar(await G.api('POST', `/imports/${r.id}/confirm`, { avisos: [...marcados] })); await rodar(r.id);
  });
  if ($('#iplContinuar')) $('#iplContinuar').onclick = G.run(() => rodar(r.id));
  if ($('#iplCancelar')) $('#iplCancelar').onclick = G.run(async () => {
    if (!confirm(aberto ? 'Descartar esta planilha? Nada foi gravado.' : 'Parar? O que já entrou continua no sistema; o resto é descartado.')) return;
    desenhar(await G.api('POST', `/imports/${r.id}/cancel`)); await historico();
  });
}
/** Grava em partes até acabar; a agenda, em quatro filas (cada agendamento passa por todas as regras). Se cair, Continuar retoma. */
async function rodar(id) {
  if (rodando) return;
  rodando = true;
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const fila = async () => {
    for (let erros = 0; ;) {
      let r;
      try { r = await G.api('POST', `/imports/${id}/run`); erros = 0; } catch (e) { if ((e.status < 500 && e.status !== 429) || ++erros > 3) throw e; await espera(1500); continue; }
      const p = $('#iplProg'), feitas = r.contagem.importado + r.contagem.falhou;
      if (p && feitas > p.value) { p.value = feitas; $('#iplFeitas').textContent = `${feitas} de ${p.max}`; }
      if (!r.restam) return;
      if (!r.gravadas) await espera(1000);   // as linhas que faltam estão nas outras filas
    }
  };
  let falha = null;
  try {
    desenhar(await G.api('GET', `/imports/${id}`));
    const r = await Promise.allSettled(Array.from({ length: atual.tipo === 'agenda' ? 4 : 1 }, fila));
    falha = r.find((x) => x.status === 'rejected')?.reason ?? null;
  } finally { rodando = false; }
  desenhar(await G.api('GET', `/imports/${id}`)); await historico();
  if (atual.situacao !== 'concluido' && falha) throw falha;
  G.toast(`${atual.contagem.importado} linha(s) importada(s)${atual.contagem.falhou ? `; ${atual.contagem.falhou} não entraram` : ''}`);
}
async function historico() {
  const r = await G.api('GET', '/imports');
  modelo = r.modelo; maxLinhas = r.max_linhas;
  $('#iplHist').innerHTML = r.lotes.length ? G.table([['Planilha', (l) => `<b>${esc(l.arquivo)}</b><div class="sub">${TIPO[l.tipo]} · ${l.total} linha(s)</div>`],
    ['Enviada', (l) => `${esc(new Date(l.em).toLocaleString('pt-BR', { timeZone: G.tz(), dateStyle: 'short', timeStyle: 'short' }))}<div class="sub">${esc(l.por)}</div>`],
    ['Situação', (l) => `${LOTE[l.situacao]}${l.contagem.importado ? `<div class="sub">${l.contagem.importado} importada(s)</div>` : ''}`],
    ['', (l) => `<button type="button" class="sm" data-ipl-ver="${l.id}">Abrir</button>`]], r.lotes) : '<p class="muted estado-vazio">Nenhuma planilha enviada ainda.</p>';
  document.querySelectorAll('[data-ipl-ver]').forEach((b) => b.onclick = G.run(async () => { if (rodando) return; marcados.clear(); desenhar(await G.api('GET', `/imports/${b.dataset.iplVer}`)); $('#iplLote').scrollIntoView({ block: 'start' }); }));
}
export const carregarImportar = () => historico();

export function iniciarImportar(g) {
  G = g;
  $('#iplModelo').onclick = G.run(async () => {
    if (!modelo) await historico();
    const t = $('#iplTipo').value, href = URL.createObjectURL(new Blob([`\ufeff${modelo[t].join(';')}\r\n`], { type: 'text/csv;charset=utf-8' }));
    Object.assign(document.createElement('a'), { href, download: `modelo-${t}.csv` }).click(); setTimeout(() => URL.revokeObjectURL(href), 60_000);
  });
  $('#iplForm').onsubmit = (ev) => { ev.preventDefault(); G.run(async () => {
    const arq = $('#iplArq').files[0]; if (!arq || rodando) return;
    const b = $('#iplEnviar'); b.disabled = true; b.textContent = 'Conferindo…';
    try {
      const [cab, ...resto] = await lerArquivo(arq);
      while (resto.length && !resto.at(-1).some((x) => x.trim())) resto.pop();
      if (!cab?.some((x) => x.trim()) || !resto.length) throw new Error('A planilha está vazia ou a primeira linha não traz os nomes das colunas.');
      if (resto.length > maxLinhas) throw new Error(`A planilha tem ${resto.length} linhas: envie até ${maxLinhas} por vez.`);
      marcados.clear();
      desenhar(await G.api('POST', '/imports', { tipo: $('#iplTipo').value, arquivo: arq.name.slice(-160), colunas: cab.slice(0, 80).map((x) => x.slice(0, 120)), linhas: resto.map((l) => l.slice(0, 80).map((x) => x.slice(0, 600))) }));
      ev.target.reset(); await historico();
    } finally { b.disabled = false; b.textContent = 'Conferir planilha'; }
  })(); };
}
