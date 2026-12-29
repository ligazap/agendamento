// Croft — fichas por especialidade (ADR-698): o administrador monta; o médico preenche no consultório ou no prontuário.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s, r = document) => r.querySelector(s), todos = (s, r = document) => [...r.querySelectorAll(s)];
const num = (v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
let G = null, lista = null, edit = null;
const dia = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: G.tz() });
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), dateStyle: 'short', timeStyle: 'short' });
const TIPOS = { numero: 'Número', escolha: 'Uma escolha', varias: 'Várias escolhas', sim_nao: 'Sim ou não', texto: 'Texto curto', texto_longo: 'Texto longo', data: 'Data', titulo: 'Título de seção' };
const EXEMPLOS = {
  'Cardiologia': [['Exame', 'titulo'], ['Pressão sistólica', 'numero', { unidade: 'mmHg', min: 40, max: 300, grafico: true, obrigatorio: true }], ['Pressão diastólica', 'numero', { unidade: 'mmHg', min: 20, max: 200, grafico: true, obrigatorio: true }],
    ['Frequência cardíaca', 'numero', { unidade: 'bpm', min: 20, max: 300, grafico: true }], ['Peso', 'numero', { unidade: 'kg', min: 1, max: 400, grafico: true }], ['Classe funcional (NYHA)', 'escolha', { opcoes: ['I', 'II', 'III', 'IV'] }],
    ['Sintomas', 'varias', { opcoes: ['Dor no peito', 'Falta de ar', 'Palpitação', 'Edema', 'Síncope'] }], ['Ritmo no eletrocardiograma', 'texto'], ['Fração de ejeção', 'numero', { unidade: '%', min: 5, max: 90, grafico: true }]],
  'Diabetes e endocrinologia': [['Peso', 'numero', { unidade: 'kg', min: 1, max: 400, grafico: true }], ['Circunferência abdominal', 'numero', { unidade: 'cm', min: 30, max: 250, grafico: true }], ['Glicemia em jejum', 'numero', { unidade: 'mg/dL', min: 20, max: 900, grafico: true }],
    ['Hemoglobina glicada', 'numero', { unidade: '%', min: 3, max: 20, grafico: true }], ['Teve hipoglicemia desde a última consulta', 'sim_nao', { obrigatorio: true }], ['Pés examinados', 'sim_nao'], ['Observações', 'texto_longo']],
  'Ortopedia': [['Local da queixa', 'texto', { obrigatorio: true }], ['Lado', 'escolha', { opcoes: ['Direito', 'Esquerdo', 'Os dois', 'Não se aplica'] }], ['Dor (0 a 10)', 'numero', { min: 0, max: 10, grafico: true, obrigatorio: true }],
    ['Flexão', 'numero', { unidade: 'graus', min: 0, max: 180, grafico: true }], ['Achados', 'varias', { opcoes: ['Edema', 'Bloqueio', 'Instabilidade', 'Perda de força', 'Alteração de sensibilidade'] }], ['Exame físico', 'texto_longo']],
};
const buscarLista = async (de_novo) => (lista = (!de_novo && lista) || await G.api('GET', '/clinical-forms'));

// ------------------------------------------------------------------ tela do administrador
export async function carregarFichas() {
  edit = null; await buscarLista(true);
  const adm = G.getMe()?.papel === 'admin';
  $('#fiNovas').hidden = !adm; $('#fiEditor').innerHTML = '';
  $('#fiLista').innerHTML = lista.fichas.length ? G.table([
    ['Ficha', (f) => `<b>${esc(f.nome)}</b><div class="sub">${esc(f.codigo)} · versão ${f.versao}</div>`], ['Especialidade', (f) => esc(f.especialidade?.nome ?? 'Todas')],
    ['Campos', (f) => { const n = f.campos.filter((c) => c.tipo !== 'titulo'), g = n.filter((c) => c.grafico).length; return `${n.length}${g ? `<div class="sub">${g} com gráfico</div>` : ''}`; }],
    ['Preenchidas', (f) => f.usos], ['Situação', (f) => (f.ativa ? 'Ativa' : '<span class="muted">Inativa</span>')], ['Última mudança', (f) => `${quando(f.alterada.em)}<div class="sub">${esc(f.alterada.por)}</div>`],
    ['', (f) => (adm ? `<div class="actions"><button type="button" class="sm" data-fi-ed="${f.id}">Editar</button> <button type="button" class="sm" data-fi-sit="${f.id}">${f.ativa ? 'Inativar' : 'Reativar'}</button></div>` : '')]], lista.fichas)
    : `<p class="muted estado-vazio">Nenhuma ficha ainda.${adm ? ' Comece por um exemplo ou por uma ficha em branco.' : ' O administrador monta as fichas aqui.'}</p>`;
  todos('[data-fi-ed]').forEach((b) => b.onclick = () => { const f = lista.fichas.find((x) => x.id === b.dataset.fiEd); editar({ id: f.id, nome: f.nome, esp: f.especialidade?.id ?? '', campos: structuredClone(f.campos), usos: f.usos }); });
  todos('[data-fi-sit]').forEach((b) => b.onclick = G.run(async () => {
    const f = lista.fichas.find((x) => x.id === b.dataset.fiSit);
    if (f.ativa && !await G.ask('Inativar ficha', `<p>A ficha <b>${esc(f.nome)}</b> deixa de aparecer para preencher. As já preenchidas continuam no prontuário.</p>`)) return;
    await G.api('PATCH', `/clinical-forms/${f.id}`, { ativa: !f.ativa }); G.toast(f.ativa ? 'Ficha inativada' : 'Ficha reativada'); await carregarFichas();
  }));
}
function editar(f) {
  edit = f; edit.campos.forEach((c) => { c.k = c.k ?? Math.random().toString(36).slice(2); });
  desenharEditor(); $('#fiEditor').scrollIntoView({ block: 'start', behavior: 'smooth' }); $('#fiNome').focus({ preventScroll: true });
}
function desenharEditor() {
  const T = (c, i) => { const n = i + 1, q = `do campo ${n}`;
    return `<fieldset class="fi-campo${c.tipo === 'titulo' ? ' fi-titulo' : ''}" data-i="${i}"><legend>${n}</legend>
      <label class="fi-largo">${c.tipo === 'titulo' ? 'Título' : 'Nome do campo'} <input data-c="rotulo" maxlength="120" required value="${esc(c.rotulo)}"></label>
      <label>Tipo <select data-c="tipo">${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}"${k === c.tipo ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      ${['escolha', 'varias'].includes(c.tipo) ? `<label class="fi-largo">Opções, separadas por ponto e vírgula <input data-c="opcoes" required value="${esc((c.opcoes ?? []).join('; '))}"></label>` : ''}
      ${c.tipo === 'numero' ? `<label>Unidade <input data-c="unidade" maxlength="20" value="${esc(c.unidade ?? '')}"></label><label>Mínimo <input data-c="min" type="number" step="any" value="${c.min ?? ''}"></label><label>Máximo <input data-c="max" type="number" step="any" value="${c.max ?? ''}"></label>` : ''}
      <div class="fi-marcas">${c.tipo === 'titulo' ? '' : `<label class="inline"><input type="checkbox" data-c="obrigatorio"${c.obrigatorio ? ' checked' : ''}> Obrigatório</label>`}${c.tipo === 'numero' ? `<label class="inline"><input type="checkbox" data-c="grafico"${c.grafico ? ' checked' : ''}> Mostrar em gráfico</label>` : ''}
        <span class="actions"><button type="button" class="sm" data-a="sobe" aria-label="Subir o ${q}"${i ? '' : ' disabled'}>↑</button><button type="button" class="sm" data-a="desce" aria-label="Descer o ${q}"${i < edit.campos.length - 1 ? '' : ' disabled'}>↓</button><button type="button" class="sm" data-a="tira" aria-label="Tirar o ${q}">Tirar</button></span></div></fieldset>`; };
  $('#fiEditor').innerHTML = `<form class="card" id="fiForm"><h3>${edit.id ? 'Editar ficha' : 'Nova ficha'}</h3>
    ${edit.usos ? `<p class="aviso-faixa">Esta ficha já foi preenchida ${edit.usos} vez(es). A mudança vale para as próximas. Trocar o tipo ou a unidade de um número começa um gráfico novo.</p>` : ''}
    <div class="fi-cab"><label>Nome da ficha <input id="fiNome" maxlength="80" minlength="2" required value="${esc(edit.nome)}"></label>
      <label>Especialidade <select id="fiEsp"><option value="">Todas</option>${lista.especialidades.map((e) => `<option value="${e.id}"${e.id === edit.esp ? ' selected' : ''}>${esc(e.nome)}</option>`).join('')}</select></label></div>
    <div id="fiCampos">${edit.campos.map(T).join('')}</div>
    <div class="toolbar"><button type="button" id="fiMais">Adicionar campo</button><button type="button" id="fiVer">Ver como fica</button></div>
    <div id="fiPrevia"></div><p class="error small" id="fiErro" role="alert"></p>
    <div class="toolbar"><button class="primary">Salvar ficha</button><button type="button" id="fiSair">Cancelar</button></div></form>`;
  const F = $('#fiForm');
  F.oninput = (ev) => { ler(); if (ev.target.dataset.c === 'tipo') { const i = ev.target.closest('[data-i]').dataset.i; desenharEditor(); $(`#fiCampos [data-i="${i}"] [data-c="tipo"]`).focus(); } };
  $('#fiCampos').onclick = (ev) => { const b = ev.target.closest('[data-a]'); if (!b) return; ler();
    const i = Number(b.closest('[data-i]').dataset.i), c = edit.campos, a = b.dataset.a, j = a === 'sobe' ? i - 1 : i + 1;
    if (a === 'tira') c.splice(i, 1); else [c[i], c[j]] = [c[j], c[i]];
    desenharEditor(); ($(`#fiCampos [data-i="${a === 'tira' ? Math.min(i, c.length - 1) : j}"] [data-a="${a}"]:not(:disabled)`) ?? $('#fiMais')).focus(); };
  $('#fiMais').onclick = () => { ler(); edit.campos.push({ rotulo: '', tipo: 'texto', obrigatorio: false, grafico: false }); desenharEditor(); $('#fiCampos > :last-child [data-c="rotulo"]').focus(); };
  $('#fiVer').onclick = () => { ler(); $('#fiPrevia').innerHTML = `<div class="fi-previa"><p class="muted small">Prévia: nada do que for escrito aqui é guardado.</p>${camposHtml(edit.campos.map((c, i) => ({ ...c, id: `p${i}` })), {}, 'previa')}</div>`; };
  $('#fiSair').onclick = () => { edit = null; $('#fiEditor').innerHTML = ''; };
  F.onsubmit = (ev) => { ev.preventDefault(); G.run(async () => {
    ler(); $('#fiErro').textContent = '';
    if (!edit.campos.length) { $('#fiErro').textContent = 'Adicione pelo menos um campo.'; return; }
    const corpo = { nome: edit.nome.trim(), especialidade_id: edit.esp || null, campos: edit.campos.map(({ k: _k, ...c }) => ({ rotulo: c.rotulo.trim(), tipo: c.tipo, obrigatorio: !!c.obrigatorio, grafico: !!c.grafico, ...(c.id ? { id: c.id } : {}),
      ...(['escolha', 'varias'].includes(c.tipo) ? { opcoes: c.opcoes } : {}), ...(c.tipo === 'numero' ? { ...(c.unidade ? { unidade: c.unidade } : {}), ...(c.min != null ? { min: c.min } : {}), ...(c.max != null ? { max: c.max } : {}) } : {}) })) };
    try { await G.api(edit.id ? 'PUT' : 'POST', `/clinical-forms${edit.id ? `/${edit.id}` : ''}`, corpo); } catch (e) { $('#fiErro').textContent = e.message; throw e; }
    G.toast('Ficha salva'); await carregarFichas();
  })(); };
}
function ler() {
  edit.nome = $('#fiNome').value; edit.esp = $('#fiEsp').value;
  todos('#fiCampos [data-i]').forEach((el) => { const c = edit.campos[Number(el.dataset.i)];
    todos('[data-c]', el).forEach((x) => { const k = x.dataset.c;
      c[k] = x.type === 'checkbox' ? x.checked : k === 'opcoes' ? x.value.split(';').map((s) => s.trim()).filter(Boolean) : ['min', 'max'].includes(k) ? (x.value === '' ? undefined : Number(x.value)) : x.value; }); });
}

// ------------------------------------------------------------------ campos para preencher (também a prévia)
function camposHtml(campos, r, pre) {
  return `<div class="fi-campos">${campos.map((c) => {
    if (c.tipo === 'titulo') return `<h4 class="fi-sec">${esc(c.rotulo)}</h4>`;
    const v = r[c.id], nm = `${pre}-${c.id}`, rot = `${esc(c.rotulo)}${c.unidade ? ` <span class="muted">(${esc(c.unidade)})</span>` : ''}${c.obrigatorio ? ' <span class="fi-ob" title="obrigatório">*</span>' : ''}`;
    const faixa = c.tipo === 'numero' && (c.min != null || c.max != null) ? `${c.min == null ? `até ${num(c.max)}` : c.max == null ? `a partir de ${num(c.min)}` : `de ${num(c.min)} a ${num(c.max)}`}` : '';
    const erro = `<span class="error small" data-erro="${c.id}"></span>`;
    if (['varias', 'sim_nao', 'escolha'].includes(c.tipo) && (c.tipo !== 'escolha' || c.opcoes.length <= 6)) {
      const ops = c.tipo === 'sim_nao' ? [['sim', 'Sim'], ['nao', 'Não']] : c.opcoes.map((o) => [o, o]), sel = c.tipo === 'sim_nao' ? (v === true ? ['sim'] : v === false ? ['nao'] : []) : [].concat(v ?? []);
      return `<fieldset class="fi-ops" data-f="${c.id}"><legend>${rot}</legend>${ops.map(([k, t]) => `<label class="inline"><input type="${c.tipo === 'varias' ? 'checkbox' : 'radio'}" name="${nm}" value="${esc(k)}"${sel.includes(k) ? ' checked' : ''}> ${esc(t)}</label>`).join('')}${erro}</fieldset>`;
    }
    const campo = c.tipo === 'texto_longo' ? `<textarea rows="3" maxlength="4000">${esc(v ?? '')}</textarea>` : c.tipo === 'escolha' ? `<select><option value="">Escolha…</option>${c.opcoes.map((o) => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`
      : c.tipo === 'numero' ? `<input type="text" inputmode="decimal" autocomplete="off" value="${v == null ? '' : String(v).replace('.', ',')}">` : c.tipo === 'data' ? `<input type="date" value="${esc(v ?? '')}">` : `<input maxlength="300" value="${esc(v ?? '')}">`;
    return `<label data-f="${c.id}"${c.tipo === 'texto_longo' ? ' class="fi-largo"' : ''}>${rot}${faixa ? ` <span class="muted small">${faixa}</span>` : ''}${campo}${erro}</label>`;
  }).join('')}</div>`;
}
function lerRespostas(raiz, campos) {
  const r = {};
  for (const c of campos) {
    const el = raiz.querySelector(`[data-f="${c.id}"]`); if (!el) continue;
    if (el.tagName === 'FIELDSET') { const m = todos('input:checked', el).map((x) => x.value); if (m.length) r[c.id] = c.tipo === 'varias' ? m : c.tipo === 'sim_nao' ? m[0] === 'sim' : m[0]; continue; }
    const t = el.querySelector('input,select,textarea').value.trim(); if (!t) continue;
    // número: aceita vírgula; o que não for número segue como texto e o servidor aponta o campo
    if (c.tipo === 'numero') { const n = Number((/,/.test(t) ? t.replace(/\./g, '') : t).replace(',', '.')); r[c.id] = Number.isFinite(n) ? n : t; } else r[c.id] = t;
  }
  return r;
}
const valor = (c, v) => (c.tipo === 'numero' ? `${num(v)}${c.unidade ? ` ${c.unidade}` : ''}` : c.tipo === 'sim_nao' ? (v ? 'Sim' : 'Não') : c.tipo === 'data' ? v.split('-').reverse().join('/') : Array.isArray(v) ? v.join(', ') : v);
const respondidos = (f) => f.campos.filter((c) => c.tipo !== 'titulo' && f.respostas[c.id] != null);
const emTexto = (f) => respondidos(f).map((c) => `${c.rotulo}: ${valor(c, f.respostas[c.id])}`).join('\n');

/** Uma série por gráfico: linha fina, pontos com a data e o valor ao passar o mouse, primeiro e último valor escritos. */
export function grafico(s) {
  const p = s.pontos, W = 320, H = 116, E = 12, D = 12, C = 24, B = 22, vs = p.map((x) => x.valor), t = p.map((x) => +new Date(x.em));
  let mi = s.min ?? Math.min(...vs), ma = s.max ?? Math.max(...vs); if (mi === ma) { mi -= 1; ma += 1; }
  const x = (i) => E + (t.at(-1) === t[0] ? i / (p.length - 1) : (t[i] - t[0]) / (t.at(-1) - t[0])) * (W - E - D), y = (v) => C + (1 - (v - mi) / (ma - mi)) * (H - C - B);
  const u = p.length - 1, rot = (i, a) => `<text x="${x(i)}" y="${y(vs[i]) - 8}" text-anchor="${a}">${num(vs[i])}</text>`;
  return `<figure class="fi-graf"><figcaption><b>${esc(s.campo)}</b>${s.unidade ? ` (${esc(s.unidade)})` : ''}<span class="muted small"> ${esc(s.ficha)}</span></figcaption>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.campo)}: de ${num(vs[0])} em ${dia(p[0].em)} a ${num(vs[u])} em ${dia(p[u].em)}">
      <line class="fi-eixo" x1="${E}" x2="${W - D}" y1="${H - B + 4}" y2="${H - B + 4}"/><polyline points="${p.map((_, i) => `${x(i).toFixed(1)},${y(vs[i]).toFixed(1)}`).join(' ')}"/>
      ${p.map((q, i) => `<g><circle class="fi-ponto" cx="${x(i).toFixed(1)}" cy="${y(vs[i]).toFixed(1)}" r="4"/><circle class="fi-alvo" cx="${x(i).toFixed(1)}" cy="${y(vs[i]).toFixed(1)}" r="12"><title>${dia(q.em)}: ${num(q.valor)}${s.unidade ? ` ${esc(s.unidade)}` : ''}</title></circle></g>`).join('')}
      ${rot(0, 'start')}${rot(u, 'end')}<text class="fi-data" x="${E}" y="${H - 4}">${dia(p[0].em)}</text><text class="fi-data" x="${W - D}" y="${H - 4}" text-anchor="end">${dia(p[u].em)}</text></svg>
    <details><summary>Valores</summary>${G.table([['Data', (q) => dia(q.em)], ['Valor', (q) => num(q.valor)], [s.coluna ?? 'Ficha', (q) => esc(q.codigo)]], [...p].reverse())}</details></figure>`;
}

// ------------------------------------------------------------------ fichas do paciente (consultório e prontuário)
const rascunhos = new Map();   // o que está sendo preenchido sobrevive a redesenhar a tela; nunca vai para o navegador
let serie = 0;
/** o: { prontuario, protocolo?, profissional? (id), usar?(texto) } */
export async function montarFichas(el, o) {
  const pre = `fi${++serie}`, chave = o.prontuario;
  const [l, d] = await Promise.all([buscarLista(true), G.api('GET', `/records/forms?prontuario=${encodeURIComponent(o.prontuario)}`)]);
  if (!el.isConnected) return;
  const profs = G.catalogo()?.profissionais ?? [], ativas = l.fichas.filter((f) => f.ativa);
  const lembrado = sessionStorage.getItem('lsFichaProf'), prof = profs.find((p) => p.id === o.profissional) ?? profs.find((p) => p.id === lembrado);
  const daEsp = (f) => !f.especialidade || (prof && f.especialidade.codigo === prof.especialidade), ordem = [...ativas].sort((a, b) => Number(daEsp(b)) - Number(daEsp(a)));
  const graf = d.series.filter((s) => s.pontos.length > 1);
  el.innerHTML = `${ativas.length ? `<div class="toolbar"><label class="inline">Ficha <select data-r="qual">${ordem.map((f) => `<option value="${f.id}">${esc(f.nome)}${f.especialidade ? ` (${esc(f.especialidade.nome)})` : ''}</option>`).join('')}</select></label><button type="button" data-r="nova">Preencher ficha</button></div>`
      : '<p class="muted estado-vazio">Nenhuma ficha montada. O administrador cria em Fichas por especialidade.</p>'}
    <div data-r="form"></div>${graf.length ? `<div class="fi-grafs">${graf.map(grafico).join('')}</div>` : ''}
    ${d.fichas.length ? d.fichas.map((f, i) => `<details class="fi-feita${f.corrigida_por ? ' fi-velha' : ''}"${i === 0 && !f.corrigida_por ? ' open' : ''}><summary><b>${esc(f.nome)}</b> · ${dia(f.em)} · ${esc(f.profissional.nome)}${f.corrigida_por ? ` · corrigida pela ${esc(f.corrigida_por)}` : ''}</summary>
      <dl>${respondidos(f).map((c) => `<div><dt>${esc(c.rotulo)}</dt><dd>${esc(valor(c, f.respostas[c.id]))}</dd></div>`).join('')}</dl>
      <p class="sub">${esc(f.codigo)}${f.atendimento ? ` · ${esc(f.atendimento)}` : ''} · assinada por ${esc(f.assinado.por)} em ${quando(f.assinado.em)}${f.substitui ? ` · corrige a ${esc(f.substitui.codigo)}: ${esc(f.substitui.motivo)}` : ''}</p>
      ${f.corrigida_por ? '' : `<div class="actions">${o.usar ? `<button type="button" class="sm" data-usar="${f.id}">Usar na evolução</button> ` : ''}<button type="button" class="sm" data-corr="${f.id}">Corrigir</button></div>`}</details>`).join('') : ativas.length ? '<p class="muted small">Nenhuma ficha preenchida para este paciente.</p>' : ''}`;
  const R = (n) => el.querySelector(`[data-r="${n}"]`);
  const abrir = (x) => {   // x: { ficha_id, versao, nome, campos, respostas, substitui? }
    rascunhos.set(chave, x);
    R('form').innerHTML = `<form class="card" novalidate><h4>${x.substitui ? `Corrigir ${esc(x.substitui.codigo)}` : esc(x.nome)}</h4><p class="muted small">Campos com * são obrigatórios. Depois de salva, a ficha fica assinada e não se altera: a correção fica ao lado da original.</p>
      <label class="fi-prof">Profissional que assina <select data-r="prof"><option value="">Escolha…</option>${profs.map((p) => `<option value="${p.id}"${p.id === (x.prof ?? prof?.id) ? ' selected' : ''}>${esc(p.nome)}</option>`).join('')}</select></label>
      ${camposHtml(x.campos, x.respostas, pre)}${x.substitui ? `<label>Motivo da correção <input data-r="motivo" maxlength="300" value="${esc(x.motivo ?? '')}"></label>` : ''}
      <p class="error small" data-r="erro" role="alert"></p><div class="toolbar"><button class="primary">Assinar e salvar</button><button type="button" data-r="sair">Descartar</button></div></form>`;
    const F = R('form').querySelector('form');
    F.oninput = () => { x.respostas = lerRespostas(F, x.campos); x.prof = R('prof').value; x.motivo = R('motivo')?.value; };
    R('sair').onclick = () => { rascunhos.delete(chave); R('form').innerHTML = ''; };
    F.onsubmit = (ev) => { ev.preventDefault(); G.run(async () => {
      F.oninput(); R('erro').textContent = ''; todos('[data-erro]', F).forEach((e) => { e.textContent = ''; });
      if (!x.prof) { R('erro').textContent = 'Escolha o profissional que assina.'; R('prof').focus(); return; }
      if (x.substitui && (x.motivo ?? '').trim().length < 3) { R('erro').textContent = 'Escreva o motivo da correção.'; R('motivo').focus(); return; }
      const b = F.querySelector('button.primary'); b.disabled = true;
      try {
        const s = await G.api('POST', '/records/forms', { ficha_id: x.ficha_id, versao: x.versao, prontuario: o.prontuario, profissional_id: x.prof, respostas: x.respostas, ...(o.protocolo && !x.substitui ? { atendimento: o.protocolo } : {}),
          ...(x.substitui ? { substitui: { id: x.substitui.id, motivo: x.motivo.trim() } } : {}) });
        sessionStorage.setItem('lsFichaProf', x.prof); rascunhos.delete(chave); G.toast(`${s.codigo} assinada`); await montarFichas(el, o);
      } catch (e) {
        b.disabled = false; R('erro').textContent = e.message; const cs = e.details?.campos;
        if (!cs) throw e;
        for (const c of cs) { const m = F.querySelector(`[data-erro="${c.campo}"]`); if (m) m.textContent = c.mensagem; }
        F.querySelector(`[data-f="${cs[0].campo}"]`)?.querySelector('input,select,textarea')?.focus();
      }
    })(); };
  };
  const nova = R('nova');
  if (nova) nova.onclick = () => { const f = ativas.find((x) => x.id === R('qual').value); abrir({ ficha_id: f.id, versao: f.versao, nome: f.nome, campos: f.campos, respostas: {} }); R('form').querySelector('[data-f] input, [data-f] select, [data-f] textarea')?.focus(); };
  todos('[data-corr]', el).forEach((b) => b.onclick = () => { const f = d.fichas.find((x) => x.id === b.dataset.corr);
    abrir({ ficha_id: f.ficha_id, versao: f.versao, nome: f.nome, campos: f.campos, respostas: { ...f.respostas }, prof: f.profissional.id, substitui: { id: f.id, codigo: f.codigo } }); R('form').scrollIntoView({ block: 'center' }); });
  todos('[data-usar]', el).forEach((b) => b.onclick = G.run(() => o.usar(emTexto(d.fichas.find((x) => x.id === b.dataset.usar)))));
  if (rascunhos.has(chave)) abrir(rascunhos.get(chave));
}

export function iniciarFichas(g) {
  G = { ...g, api: (...a) => g.api(...a).catch((e) => { const m = e.code === 'VALIDACAO' && e.details?.[0]?.mensagem; if (m) { e.message = m; e.code = undefined; } throw e; }) };
  $('#fiExemplo').innerHTML = `<option value="">Em branco</option>${Object.keys(EXEMPLOS).map((k) => `<option>${esc(k)}</option>`).join('')}`;
  $('#fiNova').onclick = G.run(async () => {
    await buscarLista(); const k = $('#fiExemplo').value;
    editar({ nome: k, esp: '', usos: 0, campos: k ? EXEMPLOS[k].map(([rotulo, tipo, x]) => ({ rotulo, tipo, obrigatorio: false, grafico: false, ...structuredClone(x ?? {}) })) : [{ rotulo: '', tipo: 'texto', obrigatorio: false, grafico: false }] });
  });
}
