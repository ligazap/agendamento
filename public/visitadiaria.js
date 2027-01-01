// Croft — visita diária à beira do leito (ADR-734): o que precisa de atenção em cada internado, a visita do dia e as metas.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, L = null, V = null;
const br = (d) => String(d).slice(0, 10).split('-').reverse().join('/');
const pode = () => ['recepcao', 'admin'].includes(G.getMe()?.papel), selo = (t, c) => `<span class="badge ${c}">${esc(t)}</span>`, dias = (n) => (n === 0 ? 'internado hoje' : `internado há ${n} ${n === 1 ? 'dia' : 'dias'}`);
const opcoes = (o) => Object.entries(o);

/** Ao voltar de outra tela, o paciente aberto também se atualiza, sem perder o que estava sendo escrito. */
export async function carregarVisitaDiaria() {
  const f = $('#vdiForm'), escrevendo = f && (f.resumo.value.trim() || f.querySelector('.vdi-meta, [name="equipe"]:checked'));
  await painel(); if (!V || escrevendo) return;
  if (L.internados.some((x) => x.paciente.id === V.paciente.id)) mostrar(await G.api('GET', `/daily-rounds/${V.paciente.id}`)); else { V = null; $('#vdiDetalhe').innerHTML = ''; }
}
async function painel() {
  L = await G.api('GET', '/daily-rounds'); const r = L.resumo, m = L.metas_30d;
  $('#vdiResumo').innerHTML = `<div class="${r.sem_visita ? 'warn' : ''}"><b>${r.sem_visita}</b><span>sem visita hoje</span></div><div><b>${r.visitados}</b><span>visitados, de ${r.internados}</span></div><div class="${r.com_alerta ? 'err' : ''}"><b>${r.com_alerta}</b><span>com algo a resolver</span></div><div><b>${r.metas_abertas}</b><span>metas abertas</span></div>${m.pct == null ? '' : `<div><b>${m.pct}%</b><span>metas cumpridas em 30 dias (${m.cumpridas} de ${m.fechadas})</span></div>`}`;
  const sel = $('#vdiUnidade'), antes = sel.value, us = [...new Set(L.internados.map((x) => x.unidade).filter(Boolean))]; sel.innerHTML = `<option value="">Todos</option>${us.map((u) => `<option>${esc(u)}</option>`).join('')}`; sel.value = us.includes(antes) ? antes : ''; $('#vdiFiltro').hidden = us.length < 2;
  lista();
}
function lista() {
  const u = $('#vdiUnidade').value, l = L.internados.filter((x) => !u || x.unidade === u);
  $('#vdiLista').innerHTML = l.length ? G.table([['Leito', (x) => `<b>${esc(x.leito)}</b>${x.unidade ? `<div class="sub">${esc(x.unidade)}</div>` : ''}`], ['Paciente', (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.paciente.prontuario)}${x.paciente.idade == null ? '' : `, ${x.paciente.idade} anos`}</div><div class="sub">${dias(x.dias)}</div>`],
    ['Precisa de atenção', (x) => `${x.alertas.length ? `<ul class="vdi-al">${x.alertas.slice(0, 4).map((a) => `<li>${esc(a)}</li>`).join('')}</ul>${x.alertas.length > 4 ? `<div class="sub">e mais ${x.alertas.length - 4}</div>` : ''}` : '<span class="sub">Nada urgente</span>'}${x.outras ? `<div class="sub">${x.outras} item(ns) de rotina</div>` : ''}`],
    ['Visita', (x) => `${x.visitado_hoje ? selo('Feita hoje', 'b-ok') : selo('Hoje ainda não', 'b-agendado')}${x.metas_abertas ? `<div class="sub">${x.metas_abertas} meta(s) aberta(s)</div>` : ''}${x.alta_prevista ? `<div class="sub">alta prevista ${br(x.alta_prevista)}</div>` : ''}`], ['', (x) => `<button type="button" class="sm${x.visitado_hoje ? '' : ' primary'}" data-vdi="${x.paciente.id}">Abrir</button>`]], l) : '<p class="muted estado-vazio">Nenhum paciente internado.</p>';
  document.querySelectorAll('[data-vdi]').forEach((b) => { b.onclick = G.run(async () => mostrar(await G.api('GET', `/daily-rounds/${b.dataset.vdi}`), true)); });
}
const linhaMeta = (m, abertas) => `<li><div><b>${esc(m.meta)}</b><div class="sub">${esc(m.responsavel_nome)}, desde ${br(m.de)}${m.cumprida === false ? `. Não cumprida: ${esc(m.motivo)}` : ''}</div></div>${abertas ? `<div class="actions"><button type="button" class="sm" data-vdi-sim="${m.id}">Cumprida</button><button type="button" class="sm" data-vdi-nao="${m.id}">Não cumprida</button></div>` : selo(m.cumprida == null ? 'aberta' : m.cumprida ? 'cumprida' : 'não cumprida', m.cumprida ? 'b-ok' : m.cumprida == null ? 'b-agendado' : 'b-atrasado')}</li>`;
function mostrar(r, rolar = false) {
  V = r; const p = r.paciente, tela = (a) => (document.querySelector(`.tabs [data-tab="${a}"], [data-tab="${a}"]`) ? `<button type="button" class="sm" data-vdi-ir="${a}">Abrir tela</button>` : '');
  $('#vdiDetalhe').innerHTML = `<article class="card"><div class="rng-topo"><h3 tabindex="-1">${esc(r.leito)}: ${esc(p.nome)}</h3>${r.visitado_hoje ? selo('Visita feita hoje', 'b-ok') : selo('Sem visita hoje', 'b-agendado')}<button type="button" class="sm" id="vdiFechar">Fechar</button></div>
    <p class="sub">${esc(p.prontuario)}${p.idade == null ? '' : `, ${p.idade} anos`}. ${esc(r.motivo)}${r.medico ? `, ${esc(r.medico)}` : ''}. ${dias(r.dias).replace(/^./, (c) => c.toUpperCase())}.</p>${r.alergias.length ? `<div class="notice warn">Alergias: ${esc(r.alergias.join(', '))}</div>` : ''}
    ${r.dados.length ? `<dl class="vdi-dados">${r.dados.map((d) => `<div><dt>${esc(d.rotulo)}</dt><dd>${esc(d.valor)}</dd></div>`).join('')}</dl>` : ''}
    <h4>Precisa de atenção</h4>${r.pendencias.length ? `<ul class="vdi-itens">${r.pendencias.map((x) => `<li><div>${x.alerta ? selo(x.grupo, 'b-atrasado') : `<b>${esc(x.grupo)}</b>`} ${esc(x.texto)}</div>${tela(x.aba)}</li>`).join('')}</ul>` : '<p class="muted">Nada apontado pelo sistema.</p>'}
    <h4>Metas abertas</h4>${r.metas.length ? `<ul class="vdi-itens">${r.metas.map((m) => linhaMeta(m, true)).join('')}</ul>` : '<p class="muted">Nenhuma meta aberta.</p>'}
    ${r.visitado_hoje ? '<div class="toolbar"><button type="button" id="vdiMeta">Incluir meta</button></div>' : pode() ? formulario(r) : ''}
    ${r.visitas.length ? `<h4>Visitas desta internação</h4>${r.visitas.map((v, i) => `<details${i === 0 ? ' open' : ''}><summary>${br(v.dia)}: ${esc(v.equipe.join(', '))}</summary><p class="pre">${esc(v.resumo)}</p>${v.alta_prevista ? `<p class="small">Alta prevista para ${br(v.alta_prevista)}.</p>` : ''}${v.metas.length ? `<ul class="vdi-itens">${v.metas.map((m) => linhaMeta(m, false)).join('')}</ul>` : ''}${v.apontado.length ? `<p class="small">O sistema apontava: ${esc(v.apontado.join('; '))}.</p>` : ''}<p class="sub">${esc(v.por)}</p></details>`).join('')}` : ''}</article>`;
  const cada = (sel, f) => document.querySelectorAll(`#vdiDetalhe [${sel}]`).forEach((b) => { b.onclick = G.run(() => f(b.getAttribute(sel))); }), depois = async (aviso) => { G.toast(aviso); await atualizar(); };
  $('#vdiFechar').onclick = () => { V = null; $('#vdiDetalhe').innerHTML = ''; }; cada('data-vdi-ir', (a) => G.irPara(a));
  cada('data-vdi-sim', async (id) => { await G.api('POST', `/daily-rounds/goals/${id}`, { cumprida: true }); await depois('Meta cumprida'); });
  cada('data-vdi-nao', async (id) => { const f = await G.ask('Meta não cumprida', `<p class="small">${esc(V.metas.find((m) => m.id === id).meta)}</p>`, [{ name: 'motivo', label: 'Por quê', required: true }]); if (!f) return; await G.api('POST', `/daily-rounds/goals/${id}`, { cumprida: false, ...f }); await depois('Registrado'); });
  if ($('#vdiMeta')) $('#vdiMeta').onclick = G.run(async () => { const f = await G.ask('Incluir meta', '', [{ name: 'meta', label: 'Meta', required: true }, { name: 'responsavel', label: 'Responsável', options: opcoes(V.equipe) }]); if (!f) return; await G.api('POST', `/daily-rounds/${V.paciente.id}/goals`, f); await depois('Meta incluída'); });
  ligar(); if (rolar) { $('#vdiDetalhe h3').focus({ preventScroll: true }); $('#vdiDetalhe').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
async function atualizar() { const id = V?.paciente.id; if (id) mostrar(await G.api('GET', `/daily-rounds/${id}`)); await painel(); }
const campoMeta = (m, eq) => `<div class="vdi-meta"><label>Meta <input name="meta" maxlength="200" value="${esc(m?.meta ?? '')}"></label><label>Responsável <select name="resp">${opcoes(eq).map(([k, t]) => `<option value="${k}"${m?.area === k ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label><button type="button" class="sm" data-vdi-tira aria-label="Retirar meta">Retirar</button></div>`;
function formulario(r) {
  // a meta já aberta não é sugerida de novo
  const sug = [...new Map(r.pendencias.filter((x) => x.meta && !r.metas.some((m) => m.meta === x.meta)).map((x) => [x.meta, x])).values()];
  return `<form id="vdiForm" data-sem-rascunho><h4>Registrar a visita de hoje</h4><fieldset class="qdv-p"><legend>Quem participou</legend>${opcoes(r.equipe).map(([k, t]) => `<label class="inline"><input type="checkbox" name="equipe" value="${k}"> ${esc(t)}</label>`).join('')}</fieldset>
    <label>Resumo e plano <textarea name="resumo" class="ta-grow" rows="3" maxlength="2000" required></textarea></label><div class="rng-campos"><label>Alta prevista (opcional) <input type="date" name="alta" min="${r.hoje}" value="${r.alta_prevista && r.alta_prevista >= r.hoje ? r.alta_prevista : ''}"></label></div>
    ${sug.length ? `<p class="small">Sugestões pelo que foi apontado. Toque para incluir como meta.</p><div class="toolbar vdi-sug">${sug.map((x) => `<button type="button" class="sm" data-vdi-sug="${esc(x.meta)}" data-area="${x.area}">${esc(x.meta)}</button>`).join('')}</div>` : ''}<div id="vdiMetas"></div>
    <div class="toolbar"><button class="primary">Gravar visita</button><button type="button" id="vdiMais">Outra meta</button></div></form>`;
}
function ligar() {
  const f = $('#vdiForm'); if (!f) return;
  const nova = (m) => { $('#vdiMetas').insertAdjacentHTML('beforeend', campoMeta(m, V.equipe)); const d = $('#vdiMetas').lastElementChild; d.querySelector('[data-vdi-tira]').onclick = () => { if (m?.botao) m.botao.hidden = false; d.remove(); $('#vdiMais').focus(); }; return d; };
  $('#vdiMais').onclick = () => nova().querySelector('input').focus(); f.querySelectorAll('[data-vdi-sug]').forEach((b) => { b.onclick = () => { b.hidden = true; nova({ meta: b.dataset.vdiSug, area: b.dataset.area, botao: b }).querySelector('input').focus(); }; });
  f.onsubmit = (ev) => { ev.preventDefault(); const v = new FormData(f), b = f.querySelector('button.primary'), equipe = v.getAll('equipe'); if (!equipe.length) return G.toast('Marque quem participou da visita', true);
    const metas = [...f.querySelectorAll('.vdi-meta')].map((d) => ({ meta: d.querySelector('[name="meta"]').value.trim(), responsavel: d.querySelector('[name="resp"]').value })).filter((m) => m.meta); b.disabled = true;
    G.run(async () => { try { mostrar(await G.api('POST', `/daily-rounds/${V.paciente.id}`, { equipe, resumo: String(v.get('resumo')).trim(), alta_prevista: v.get('alta') || undefined, metas }), true); G.toast('Visita registrada'); await painel(); } finally { b.disabled = false; } })(); };
}
/** g: base das telas + { irPara(aba) } */
export function iniciarVisitaDiaria(g) { G = g; $('#vdiAtualizar').onclick = G.run(carregarVisitaDiaria); $('#vdiUnidade').onchange = lista; }
