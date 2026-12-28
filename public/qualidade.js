// Croft — documentos da qualidade e reuniões de comissões (ADR-430 a ADR-439): POPs e protocolos com versão,
// aprovação (quem escreveu não aprova), texto congelado, leitura obrigatória e revisão periódica; atas e encaminhamentos.
import { noPlano } from './menu.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const quando = (d) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const $ = (s, r = document) => r.querySelector(s);
const TIPO = { pop: 'POP', protocolo: 'Protocolo', manual: 'Manual', politica: 'Política', formulario: 'Formulário' };
const REV = { vencida: 'revisão vencida', a_vencer: 'revisar em breve', em_dia: 'em dia' };

let G = null;
const erro = (e) => G.toast(e.message, true);
const admin = () => G.getMe()?.papel === 'admin';

// ------------------------------------------------------------------ resumo e contador (ADR-439)
async function resumo() {
  const r = await G.api('GET', '/quality/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#qxResumo').innerHTML = chip(r.documentos_vigentes, 'documento(s) vigente(s)') + chip(r.para_eu_ler, 'para eu ler', 'aviso') + chip(r.revisao_vencida, 'revisão vencida', 'alerta')
    + chip(r.revisao_a_vencer, 'revisar em 30 dias', 'aviso') + chip(r.rascunhos, 'rascunho(s)') + chip(r.atas_abertas, 'ata(s) aberta(s)')
    + chip(r.encaminhamentos_pendentes, 'encaminhamento(s) pendente(s)') + chip(r.encaminhamentos_atrasados, 'atrasado(s)', 'alerta');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="docqual"]'); if (!nav) return;
  nav.querySelector('.qx-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont qx-cont tom-alerta" data-n="${n > 99 ? '99+' : n}" title="Documentos para ler, revisões vencidas e encaminhamentos atrasados"></span>`);
}

// ------------------------------------------------------------------ documentos (ADR-430 a ADR-433, ADR-438)
async function desenharDocumentos() {
  const busca = $('#qxBusca').value.trim();
  const { documentos } = await G.api('GET', `/quality/documents?situacao=${$('#qxSit').value}${busca.length >= 2 ? `&busca=${encodeURIComponent(busca)}` : ''}`);
  $('#qxDocs').innerHTML = documentos.length ? `<table><thead><tr><th>Código</th><th>Documento</th><th>Versão vigente</th><th>Leitura</th><th>Rascunho</th></tr></thead><tbody>
    ${documentos.map((d) => `<tr${d.ativo ? '' : ' class="muted"'}><td><b>${esc(d.codigo)}</b></td><td>${esc(d.titulo)}<br><small class="muted">${TIPO[d.tipo]} · ${esc(d.setor)}${d.ativo ? '' : ' · arquivado'}</small></td>
      <td>${d.vigente_id ? `<button type="button" class="sm" data-ler="${d.vigente_id}">v${d.vigente_versao}</button> <span class="gd-sit ${d.revisao === 'vencida' ? 'vencido' : d.revisao}">${REV[d.revisao]}</span><br><small class="muted">revisar até ${dataBR(d.revisar_ate)}</small>` : '<span class="muted small">ainda não aprovado</span>'}</td>
      <td>${d.vigente_id ? (d.lido ? '<span class="sp-ok">✓ lido</span>' : `<button type="button" class="sm primary" data-ler="${d.vigente_id}">Ler e confirmar</button>`) + `<br><small class="muted">${d.leituras} leitura(s)</small>` : ''}</td>
      <td>${d.rascunho_id ? `<button type="button" class="sm" data-ler="${d.rascunho_id}">v${d.rascunho_versao} em rascunho</button><br><small class="muted">${esc(d.rascunho_por)}</small>`
        : d.vigente_id && d.ativo ? `<button type="button" class="sm" data-nova="${d.id}" data-base="${d.vigente_id}">Nova versão</button>` : ''}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nenhum documento.</p>';
}

async function abrirVersao(id) {
  const v = await G.api('GET', `/quality/versions/${id}`);
  const box = $('#qxLeitor');
  const podeEditar = v.situacao === 'rascunho' && (v.minha || admin());
  box.innerHTML = `<header class="qx-cab"><div><b>${esc(v.codigo)} · ${esc(v.titulo)}</b> <span class="gd-sit ${v.situacao === 'vigente' ? 'em_dia' : v.situacao === 'rascunho' ? 'a_vencer' : ''}">v${v.versao} · ${v.situacao}</span>
      <br><small class="muted">Escrita por ${esc(v.escrita_por)} em ${quando(v.escrita_em)}${v.aprovada_por ? ` · aprovada por ${esc(v.aprovada_por)} em ${quando(v.aprovada_em)} · revisar até ${dataBR(v.revisar_ate)}` : ''}</small></div>
      <button type="button" class="sm" data-fechar-leitor>Fechar</button></header>
    ${podeEditar ? `<form id="qxRascForm" class="eq-form" data-id="${v.id}"><textarea name="texto" rows="12" required minlength="20" maxlength="50000">${esc(v.texto)}</textarea>
        <input name="mudanca" value="${esc(v.mudanca)}" placeholder="O que mudou" required minlength="3" maxlength="500">
        <div class="eq-acoes"><button class="primary">Salvar rascunho</button>${admin() ? `<button type="button" class="sm primary" data-aprovar="${v.id}">Aprovar e publicar</button>` : ''}
          <button type="button" class="sm" data-descartar="${v.id}">Descartar rascunho</button></div></form>`
      : `<div class="qx-texto">${esc(v.texto)}</div><p class="small muted">O que mudou: ${esc(v.mudanca)} · conferência SHA-256 <code>${v.hash.slice(0, 16)}…</code></p>
        <div class="eq-acoes">${v.situacao === 'vigente' && !v.lido ? `<button type="button" class="primary" data-confirmar="${v.id}">Li e entendi</button>` : v.lido ? '<span class="sp-ok">✓ Você confirmou a leitura</span>' : ''}
          ${admin() && v.situacao === 'vigente' ? `<button type="button" class="sm" data-leituras="${v.id}">Quem leu</button>` : ''}</div>`}
    <details class="qx-hist"><summary>Versões (${v.historico.length})</summary><ul class="sp-lista">${v.historico.map((h) => `<li><button type="button" class="sm" data-ler="${h.id}">v${h.versao}</button> ${h.situacao} · ${esc(h.mudanca)}
      <small class="muted">${esc(h.escrita_por)}${h.aprovada_por ? ` · aprovada por ${esc(h.aprovada_por)}` : ''}</small></li>`).join('')}</ul></details>`;
  box.hidden = false; box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ------------------------------------------------------------------ reuniões de comissões (ADR-434 a ADR-437)
async function desenharReunioes() {
  const c = $('#qxComBusca').value.trim();
  const { reunioes } = await G.api('GET', `/quality/meetings${c.length >= 2 ? `?comissao=${encodeURIComponent(c)}` : ''}`);
  $('#qxReunioes').innerHTML = reunioes.length ? reunioes.map((m) => {
    const posso = m.situacao === 'aberta' && (m.minha || admin());
    return `<article class="eq-com qx-reuniao${m.situacao === 'encerrada' ? ' lido' : ''}">
      <header><b>${esc(m.comissao)}</b> <span class="sp-quando">${dataBR(m.data)}</span> <span class="gd-sit ${m.situacao === 'aberta' ? 'a_vencer' : 'em_dia'}">${m.situacao === 'aberta' ? 'ata aberta' : 'ata encerrada'}</span>
        <small class="muted">secretário(a): ${esc(m.secretario)}</small></header>
      <p class="small"><b>Pauta:</b> ${esc(m.pauta)}</p><p class="small"><b>Participantes:</b> ${m.participantes.map(esc).join(', ')}</p>
      ${posso ? `<form class="eq-form qx-ata" data-ata="${m.id}"><textarea name="ata" rows="4" placeholder="Ata: discussões e deliberações (sem dado de paciente identificável)">${esc(m.ata ?? '')}</textarea>
          <div class="eq-acoes"><button class="sm">Salvar ata</button><button type="button" class="sm primary" data-encerrar="${m.id}">Encerrar ata</button></div></form>`
        : m.ata ? `<div class="qx-texto small">${esc(m.ata)}</div>${m.hash ? `<p class="small muted">Encerrada por ${esc(m.encerrada_por)} em ${quando(m.encerrada_em)} · SHA-256 <code>${m.hash.slice(0, 16)}…</code></p>` : ''}` : ''}
      <h4 class="qx-sub">Encaminhamentos</h4>
      ${m.encaminhamentos.length ? `<ul class="sp-lista">${m.encaminhamentos.map((a) => `<li class="${a.atrasado ? 'qx-atrasado' : ''}"><span class="sp-quando">${dataBR(a.prazo)}</span>
        <span>${esc(a.oque)} <small class="muted">— ${esc(a.responsavel)}</small>${a.situacao !== 'pendente' ? ` <span class="${a.situacao === 'concluido' ? 'sp-ok' : 'muted'}">${a.situacao}: ${esc(a.nota)}</span>` : a.atrasado ? ' <span class="gd-sit vencido">atrasado</span>' : ''}</span>
        ${a.situacao === 'pendente' ? `<button type="button" class="sm" data-concluir-enc="${a.id}">Concluir</button>${m.minha || admin() ? `<button type="button" class="sm" data-cancelar-enc="${a.id}">Cancelar</button>` : ''}` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Nenhum.</p>'}
      ${posso ? `<form class="eq-form eq-linha" data-enc="${m.id}"><input name="oque" placeholder="O quê" required minlength="5" maxlength="500"><input name="responsavel" placeholder="Responsável" required minlength="3" maxlength="120">
          <input type="date" name="prazo" required min="${m.data}"><button class="sm">Adicionar</button></form>` : ''}</article>`;
  }).join('') : '<p class="muted estado-vazio">Nenhuma reunião registrada.</p>';
}

const atualizar = () => Promise.all([resumo(), desenharDocumentos(), desenharReunioes()]).catch(erro);
const enviar = (sel, fn) => $(sel).addEventListener('submit', async (ev) => { ev.preventDefault(); try { await fn(ev.target); ev.target.reset(); await atualizar(); } catch (e) { erro(e); } });

/** Carrega a aba "Documentos e comissões" (data-tab="docqual"). */
export async function carregarQualidade() {
  if (!G) return;
  const sec = $('#tab-docqual');
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    $('#qxReuForm [name=data]').value = new Date().toLocaleDateString('en-CA');
    enviar('#qxDocForm', (f) => G.api('POST', '/quality/documents', { tipo: f.tipo.value, titulo: f.titulo.value, setor: f.setor.value, revisao_meses: Number(f.revisao.value || 24), texto: f.texto.value })
      .then((r) => { G.toast(`${r.codigo} criado em rascunho. Um administrador (outro que não quem escreveu) aprova.`); f.closest('details').open = false; }));
    enviar('#qxReuForm', (f) => G.api('POST', '/quality/meetings', { comissao: f.comissao.value, data: f.data.value, pauta: f.pauta.value,
      participantes: f.participantes.value.split(/[\n;]+/).map((s) => s.trim()).filter(Boolean) }).then(() => G.toast('Reunião registrada; escreva a ata abaixo.')));
    $('#qxSit').onchange = () => desenharDocumentos().catch(erro);
    let t = null; $('#qxBusca').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => desenharDocumentos().catch(erro), 300); });
    let t2 = null; $('#qxComBusca').addEventListener('input', () => { clearTimeout(t2); t2 = setTimeout(() => desenharReunioes().catch(erro), 300); });
    sec.addEventListener('submit', async (ev) => {
      const f = ev.target; if (!f.matches('#qxRascForm, [data-ata], [data-enc]')) return;
      ev.preventDefault();
      try {
        if (f.id === 'qxRascForm') { await G.api('PATCH', `/quality/versions/${f.dataset.id}`, { texto: f.texto.value, mudanca: f.mudanca.value }); G.toast('Rascunho salvo.'); }
        else if (f.dataset.ata) { await G.api('PATCH', `/quality/meetings/${f.dataset.ata}`, { ata: f.ata.value }); G.toast('Ata salva.'); }
        else { await G.api('POST', `/quality/meetings/${f.dataset.enc}/actions`, { oque: f.oque.value, responsavel: f.responsavel.value, prazo: f.prazo.value }); }
        await atualizar();
      } catch (e) { erro(e); }
    });
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.type === 'submit' || !b.closest('#tab-docqual')) return;
      const d = b.dataset;
      try {
        if (d.ler) { await abrirVersao(d.ler); return; }
        if (d.fecharLeitor !== undefined) { $('#qxLeitor').hidden = true; return; }
        if (d.nova) {
          const base = await G.api('GET', `/quality/versions/${d.base}`);
          const mud = prompt('O que muda nesta versão?'); if (!mud) return;
          const r = await G.api('POST', `/quality/documents/${d.nova}/versions`, { texto: base.texto, mudanca: mud });
          await atualizar(); await abrirVersao(r.versao_id); G.toast('Rascunho criado a partir da versão vigente: edite o texto e salve.'); return;
        }
        if (d.confirmar) { await G.api('POST', `/quality/versions/${d.confirmar}/read`, {}); G.toast('Leitura confirmada.'); await atualizar(); await abrirVersao(d.confirmar); return; }
        if (d.aprovar) {
          const f = $('#qxRascForm'); await G.api('PATCH', `/quality/versions/${d.aprovar}`, { texto: f.texto.value, mudanca: f.mudanca.value });
          if (!confirm('Aprovar e publicar esta versão? O texto fica congelado e a versão anterior vira obsoleta.')) return;
          const r = await G.api('POST', `/quality/versions/${d.aprovar}/approve`, {}); G.toast(`Versão publicada. Revisar até ${dataBR(r.revisar_ate)}.`); await atualizar(); await abrirVersao(d.aprovar); return;
        }
        if (d.descartar) { if (!confirm('Descartar o rascunho?')) return; await G.api('POST', `/quality/versions/${d.descartar}/discard`, {}); $('#qxLeitor').hidden = true; }
        else if (d.leituras) { const { leituras } = await G.api('GET', `/quality/versions/${d.leituras}/reads`); alert(leituras.length ? leituras.map((l) => `${l.nome} — ${quando(l.em)}`).join('\n') : 'Ninguém confirmou ainda.'); return; }
        else if (d.encerrar) {
          const f = sec.querySelector(`[data-ata="${d.encerrar}"]`); await G.api('PATCH', `/quality/meetings/${d.encerrar}`, { ata: f.ata.value });
          if (!confirm('Encerrar a ata? Depois de encerrada ela não pode mais ser alterada.')) return;
          await G.api('POST', `/quality/meetings/${d.encerrar}/close`, {}); G.toast('Ata encerrada.');
        } else if (d.concluirEnc) { const n = prompt('O que foi feito?'); if (!n) return; await G.api('POST', `/quality/actions/${d.concluirEnc}/close`, { situacao: 'concluido', nota: n }); }
        else if (d.cancelarEnc) { const n = prompt('Motivo do cancelamento:'); if (!n) return; await G.api('POST', `/quality/actions/${d.cancelarEnc}/close`, { situacao: 'cancelado', nota: n }); }
        else return;
        await atualizar();
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarQualidade({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('docqual') && api('GET', '/quality/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 600_000);
  const ir = () => document.querySelector('#tabs button[data-tab="docqual"]')?.click();
  return [
    { id: 'pops', titulo: 'POPs e protocolos', sub: 'Documentos da qualidade e leitura obrigatória', icone: 'documento', rodar: () => { ir(); setTimeout(() => $('#qxBusca')?.focus(), 400); } },
    { id: 'ata', titulo: 'Ata de reunião de comissão', sub: 'Pauta, deliberações e encaminhamentos', icone: 'conversa', rodar: ir },
  ];
}
