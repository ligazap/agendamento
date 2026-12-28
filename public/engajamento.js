// Croft — engajamento da equipe (ADR-440 a ADR-449): banco de ideias com votos e avaliação, mural de
// reconhecimento entre colegas e pesquisa de clima anônima (eNPS) com resultado só a partir do grupo mínimo.
import { noPlano } from './menu.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const quando = (d) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const $ = (s, r = document) => r.querySelector(s);
const CAT = { seguranca_paciente: 'Segurança do paciente', experiencia_paciente: 'Experiência do paciente', eficiencia: 'Eficiência', custos: 'Custos', bem_estar: 'Bem-estar da equipe', outro: 'Outro' };
const SIT = { nova: 'nova', em_avaliacao: 'em avaliação', aprovada: 'aprovada', implantada: 'implantada', recusada: 'recusada' };
const VAL = { cuidado: 'Cuidado', trabalho_em_equipe: 'Trabalho em equipe', seguranca: 'Segurança', inovacao: 'Inovação', acolhimento: 'Acolhimento', dedicacao: 'Dedicação' };
const LIKERT = ['Discordo totalmente', 'Discordo', 'Neutro', 'Concordo', 'Concordo totalmente'];

let G = null;
const erro = (e) => G.toast(e.message, true);
const admin = () => G.getMe()?.papel === 'admin';

// ------------------------------------------------------------------ resumo e contador (ADR-449)
async function resumo() {
  const r = await G.api('GET', '/engagement/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#egResumo').innerHTML = chip(r.pesquisa_para_responder, 'pesquisa para responder', 'aviso') + chip(r.ideias_abertas, 'ideia(s) em aberto') + chip(r.ideias_novas, 'ideia(s) nova(s)', admin() ? 'aviso' : '')
    + chip(r.implantadas_90_dias, 'implantada(s) em 90 dias') + chip(r.reconhecimentos_7_dias, 'reconhecimento(s) na semana');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="engaja"]'); if (!nav) return;
  nav.querySelector('.eg-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont eg-cont tom-alerta" data-n="${n > 99 ? '99+' : n}" title="Pesquisa de clima para responder${admin() ? ' e ideias novas' : ''}"></span>`);
}

// ------------------------------------------------------------------ pesquisa de clima (ADR-445 a ADR-448)
async function desenharPesquisas() {
  const { pesquisas, pergunta_enps, afirmacoes } = await G.api('GET', '/engagement/surveys');
  const aberta = pesquisas.find((p) => p.situacao === 'aberta');
  $('#egResponder').innerHTML = !aberta ? '<p class="muted small">Nenhuma pesquisa de clima aberta agora.</p>'
    : aberta.respondi ? `<p class="sp-ok">✓ Você já respondeu "${esc(aberta.titulo)}". Obrigado!</p>`
    : `<form id="egRespForm" class="eq-form" data-id="${aberta.id}"><p><b>${esc(aberta.titulo)}</b> <small class="muted">até ${dataBR(aberta.fecha)} · anônima: ninguém vê quem respondeu nem o quê</small></p>
      <fieldset class="eg-enps"><legend>${esc(pergunta_enps)}</legend>${Array.from({ length: 11 }, (_, n) => `<label><input type="radio" name="enps" value="${n}" required><span>${n}</span></label>`).join('')}</fieldset>
      ${afirmacoes.map((a, i) => `<label class="eg-likert">${esc(a)}<select name="q${i}" required><option value="">—</option>${LIKERT.map((l, k) => `<option value="${k + 1}">${l}</option>`).join('')}</select></label>`).join('')}
      <input name="setor" placeholder="Seu setor (opcional; só aparece no resultado se o setor tiver o mínimo de respostas)" maxlength="80">
      <textarea name="comentario" rows="2" maxlength="1000" placeholder="Comentário (opcional, não se identifique)"></textarea>
      <button class="primary">Enviar resposta anônima</button></form>`;
  $('#egPesquisas').innerHTML = admin() ? (pesquisas.length ? `<ul class="sp-lista">${pesquisas.map((p) => `<li><span class="sp-quando">${dataBR(p.abre)} a ${dataBR(p.fecha)}</span>
      <span>${esc(p.titulo)} <small class="muted">${p.situacao} · ${p.respostas} resposta(s) · mínimo ${p.grupo_minimo}</small></span>
      <button type="button" class="sm" data-resultado="${p.id}">Resultado</button>${p.situacao !== 'encerrada' ? `<button type="button" class="sm" data-encerrar-pesq="${p.id}">Encerrar</button>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Nenhuma pesquisa criada.</p>') : '';
}
async function mostrarResultado(id) {
  const r = await G.api('GET', `/engagement/surveys/${id}/results`);
  const box = $('#egResultado'); box.hidden = false;
  if (!r.liberado) { box.innerHTML = `<p><b>${esc(r.titulo)}</b>: ${r.respostas} resposta(s). ${esc(r.aviso)}</p>`; return; }
  const barra = (m) => `<span class="eg-barra"><span style="width:${((m - 1) / 4) * 100}%"></span></span> <b>${String(m).replace('.', ',')}</b>`;
  const g = r.geral;
  box.innerHTML = `<header class="qx-cab"><b>${esc(r.titulo)}</b><button type="button" class="sm" data-fechar-res>Fechar</button></header>
    <div class="eg-enps-res"><div><span class="eg-num ${g.enps >= 30 ? 'bom' : g.enps < 0 ? 'ruim' : ''}">${g.enps}</span><small>eNPS</small></div>
      <div class="small">${g.respostas} respostas · ${g.promotores} promotores (9–10) · ${g.neutros} neutros (7–8) · ${g.detratores} detratores (0–6)</div></div>
    <table><tbody>${r.afirmacoes.map((a, i) => `<tr><td>${esc(a)}</td><td style="min-width:200px">${barra(g.medias[i])}</td></tr>`).join('')}</tbody></table>
    ${r.setores.length ? `<h4 class="qx-sub">Por setor (com ${r.grupo_minimo}+ respostas)</h4><table><thead><tr><th>Setor</th><th>Respostas</th><th>eNPS</th></tr></thead><tbody>
      ${r.setores.map((s) => `<tr><td>${esc(s.setor)}</td><td>${s.respostas}</td><td>${s.enps}</td></tr>`).join('')}</tbody></table>` : ''}
    ${r.setores_ocultos ? `<p class="small muted">${r.setores_ocultos} setor(es) com menos de ${r.grupo_minimo} respostas não aparecem separados.</p>` : ''}
    ${r.comentarios.length ? `<h4 class="qx-sub">Comentários (ordem aleatória)</h4><ul class="eg-coment">${r.comentarios.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}`;
}

// ------------------------------------------------------------------ ideias (ADR-440 a ADR-442)
async function desenharIdeias() {
  const { ideias } = await G.api('GET', `/engagement/ideas?situacao=${$('#egIdSit').value}&ordem=${$('#egIdOrdem').value}`);
  $('#egIdeias').innerHTML = ideias.length ? ideias.map((i) => `<article class="eq-com eg-ideia${['implantada', 'recusada'].includes(i.situacao) ? ' lido' : ''}">
      <div class="eg-voto"><button type="button" data-votar="${i.id}"${i.minha || i.votei || !['nova', 'em_avaliacao'].includes(i.situacao) ? ' disabled' : ''} title="${i.minha ? 'Sua ideia' : i.votei ? 'Você já votou' : 'Apoiar esta ideia'}">▲</button><b>${i.votos}</b></div>
      <div class="eg-corpo"><header><b>${esc(i.titulo)}</b> <span class="gd-sit ${i.situacao === 'implantada' ? 'em_dia' : i.situacao === 'recusada' ? 'vencido' : 'a_vencer'}">${SIT[i.situacao]}</span>
        <small class="muted">${CAT[i.categoria]} · ${esc(i.setor)} · ${esc(i.autor)} · ${quando(i.em)}</small></header>
        <p>${esc(i.descricao)}</p>
        ${i.parecer ? `<p class="small"><b>Parecer:</b> ${esc(i.parecer)} <small class="muted">(${esc(i.avaliada_por)})</small></p>` : ''}
        ${i.resultado ? `<p class="small"><b>Resultado:</b> ${esc(i.resultado)}</p>` : ''}
        ${admin() ? `<div class="eq-acoes">${i.situacao === 'nova' ? `<button type="button" class="sm" data-avaliar="${i.id}" data-para="em_avaliacao">Em avaliação</button>` : ''}
          ${['nova', 'em_avaliacao'].includes(i.situacao) ? `<button type="button" class="sm primary" data-avaliar="${i.id}" data-para="aprovada">Aprovar</button><button type="button" class="sm" data-avaliar="${i.id}" data-para="recusada">Recusar</button>` : ''}
          ${i.situacao === 'aprovada' ? `<button type="button" class="sm primary" data-avaliar="${i.id}" data-para="implantada">Implantada</button>` : ''}</div>` : ''}</div></article>`).join('')
    : '<p class="muted estado-vazio">Nenhuma ideia aqui ainda.</p>';
}

// ------------------------------------------------------------------ reconhecimento (ADR-443, ADR-444)
async function desenharMural() {
  const { reconhecimentos, destaques_30_dias: dest } = await G.api('GET', '/engagement/recognitions');
  $('#egDestaques').innerHTML = dest.length ? `Mais reconhecidos em 30 dias: ${dest.map((d) => `<b>${esc(d.nome)}</b> (${d.reconhecimentos})`).join(' · ')}` : '';
  $('#egMural').innerHTML = reconhecimentos.length ? reconhecimentos.map((r) => `<article class="eg-cartao${r.oculto ? ' muted' : ''}"><span class="eg-valor">${VAL[r.valor]}</span>
      <p><b>${esc(r.para)}</b> <small class="muted">${esc(r.setor)}</small></p><p>“${esc(r.mensagem)}”</p>
      <footer><small class="muted">${esc(r.de)} · ${quando(r.em)}</small>
        <button type="button" class="sm" data-aplaudir="${r.id}"${r.meu || r.aplaudi || r.oculto ? ' disabled' : ''}>👏 ${r.aplausos}</button>
        ${admin() && !r.oculto ? `<button type="button" class="sm" data-ocultar="${r.id}">Ocultar</button>` : ''}${r.oculto ? `<small class="rt-falha">oculto: ${esc(r.motivo_ocultar)}</small>` : ''}</footer></article>`).join('')
    : '<p class="muted">Ninguém reconhecido ainda. Que tal começar?</p>';
}

const atualizar = () => Promise.all([resumo(), desenharPesquisas(), desenharIdeias(), desenharMural()]).catch(erro);
const enviar = (sel, fn) => $(sel).addEventListener('submit', async (ev) => { ev.preventDefault(); try { await fn(ev.target); ev.target.reset(); await atualizar(); } catch (e) { erro(e); } });

/** Carrega a aba "Ideias e clima" (data-tab="engaja"). */
export async function carregarEngajamento() {
  if (!G) return;
  const sec = $('#tab-engaja');
  sec.querySelectorAll('[data-so-admin]').forEach((x) => { x.hidden = !admin(); });
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    const f0 = $('#egPesqForm'); f0.abre.value = new Date().toLocaleDateString('en-CA'); f0.fecha.value = new Date(Date.now() + 14 * 86400000).toLocaleDateString('en-CA');
    enviar('#egIdeiaForm', (f) => G.api('POST', '/engagement/ideas', { titulo: f.titulo.value, descricao: f.descricao.value, setor: f.setor.value, categoria: f.categoria.value }).then(() => G.toast('Ideia enviada. Obrigado!')));
    enviar('#egElogioForm', (f) => G.api('POST', '/engagement/recognitions', { para: f.para.value, setor: f.setor.value, valor: f.valor.value, mensagem: f.mensagem.value }).then(() => G.toast('Reconhecimento publicado.')));
    enviar('#egPesqForm', (f) => G.api('POST', '/engagement/surveys', { titulo: f.titulo.value, abre: f.abre.value, fecha: f.fecha.value, grupo_minimo: Number(f.minimo.value || 5) }).then(() => G.toast('Pesquisa criada.')));
    ['#egIdSit', '#egIdOrdem'].forEach((s) => { $(s).onchange = () => desenharIdeias().catch(erro); });
    sec.addEventListener('submit', async (ev) => {
      const f = ev.target; if (f.id !== 'egRespForm') return; ev.preventDefault();
      try {
        await G.api('POST', `/engagement/surveys/${f.dataset.id}/answer`, { enps: Number(f.enps.value), notas: [0, 1, 2, 3, 4].map((i) => Number(f[`q${i}`].value)),
          ...(f.setor.value.trim() ? { setor: f.setor.value } : {}), ...(f.comentario.value.trim() ? { comentario: f.comentario.value } : {}) });
        G.toast('Resposta enviada de forma anônima. Obrigado!'); await atualizar();
      } catch (e) { erro(e); }
    });
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.type === 'submit') return;
      const d = b.dataset;
      try {
        if (d.votar) await G.api('POST', `/engagement/ideas/${d.votar}/vote`, {});
        else if (d.avaliar) {
          const pede = d.para === 'em_avaliacao' ? null : prompt(d.para === 'implantada' ? 'Resultado da implantação:' : 'Parecer para quem propôs:');
          if (d.para !== 'em_avaliacao' && !pede) return;
          await G.api('POST', `/engagement/ideas/${d.avaliar}/review`, { situacao: d.para, ...(pede ? { nota: pede } : {}) });
        } else if (d.aplaudir) await G.api('POST', `/engagement/recognitions/${d.aplaudir}/clap`, {});
        else if (d.ocultar) { const m = prompt('Motivo para ocultar:'); if (!m) return; await G.api('POST', `/engagement/recognitions/${d.ocultar}/hide`, { motivo: m }); }
        else if (d.resultado) { await mostrarResultado(d.resultado); return; }
        else if (d.fecharRes !== undefined) { $('#egResultado').hidden = true; return; }
        else if (d.encerrarPesq) { if (!confirm('Encerrar a pesquisa agora?')) return; await G.api('POST', `/engagement/surveys/${d.encerrarPesq}/close`, {}); }
        else return;
        await atualizar();
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarEngajamento({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('engaja') && api('GET', '/engagement/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 900_000);
  const ir = () => document.querySelector('#tabs button[data-tab="engaja"]')?.click();
  return [
    { id: 'ideia', titulo: 'Enviar ideia de melhoria', sub: 'Banco de ideias da equipe', icone: 'estrela', rodar: () => { ir(); setTimeout(() => $('#egIdeiaForm [name=titulo]')?.focus(), 400); } },
    { id: 'elogio', titulo: 'Reconhecer um colega', sub: 'Mural de reconhecimento', icone: 'pessoa', rodar: () => { ir(); setTimeout(() => $('#egElogioForm [name=para]')?.focus(), 400); } },
    { id: 'clima', titulo: 'Pesquisa de clima', sub: 'Anônima', icone: 'grafico', rodar: ir },
  ];
}
