// Croft — serviços internos (ADR-410 a ADR-419): reserva de salas e equipamentos, chamados entre setores
// (prazo, atendimento, conclusão e avaliação), malote de documentos e contador no menu.
import { noPlano } from './menu.js';
import { icone } from './icones.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const quando = (d) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const hora = (d) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const $ = (s, r = document) => r.querySelector(s);
const CAT = { ti: 'TI', copa: 'Copa', servicos_gerais: 'Serviços gerais', transporte_documentos: 'Transporte de documentos', outro: 'Outro' };
const SIT = { aberto: 'aberto', em_atendimento: 'em atendimento', concluido: 'concluído', cancelado: 'cancelado' };

let G = null;
const erro = (e) => G.toast(e.message, true);
const admin = () => G.getMe()?.papel === 'admin';
const hojeLocal = () => new Date().toLocaleDateString('en-CA');

// ------------------------------------------------------------------ resumo e contador (ADR-419)
async function resumo() {
  const r = await G.api('GET', '/internal/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#siResumo').innerHTML = chip(r.reservas_hoje, 'reserva(s) hoje') + chip(r.minhas_reservas, 'reserva(s) minha(s)')
    + chip(r.chamados_abertos, 'chamado(s) aberto(s)', 'aviso') + chip(r.chamados_atrasados, 'fora do prazo', 'alerta') + chip(r.para_avaliar, 'para eu avaliar', 'aviso')
    + chip(r.malotes_pendentes, 'malote(s) a receber') + chip(r.malotes_atrasados, 'malote(s) atrasado(s)', 'alerta');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="servicos"]'); if (!nav) return;
  nav.querySelector('.si-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont si-cont tom-alerta" data-n="${n > 99 ? '99+' : n}" title="Chamados fora do prazo e malotes atrasados"></span>`);
}

// ------------------------------------------------------------------ reservas (ADR-410 a ADR-412)
let listaRecursos = [];
async function desenharReservas() {
  const [{ recursos }, { reservas }] = await Promise.all([G.api('GET', '/internal/resources'), G.api('GET', `/internal/bookings?data=${$('#siData').value || hojeLocal()}`)]);
  listaRecursos = recursos;
  const sel = $('#siResForm [name=recurso]'); const atual = sel.value;
  sel.innerHTML = recursos.filter((r) => r.ativo).map((r) => `<option value="${r.id}">${esc(r.nome)}${r.capacidade ? ` (${r.capacidade} lugares)` : ''}</option>`).join('');
  if (atual) sel.value = atual;
  $('#siResForm').hidden = !recursos.some((r) => r.ativo);
  $('#siReservas').innerHTML = recursos.length ? recursos.filter((r) => r.ativo || admin()).map((r) => {
    const doDia = reservas.filter((b) => b.recurso_id === r.id);
    return `<div class="si-rec${r.ativo ? '' : ' muted'}"><header><b>${esc(r.nome)}</b> <small class="muted">${r.tipo === 'sala' ? 'sala' : 'equipamento'}${r.capacidade ? ` · ${r.capacidade} lugares` : ''}${r.obs ? ` · ${esc(r.obs)}` : ''}${r.ativo ? '' : ' · desativado'}</small>
        ${admin() ? `<button type="button" class="sm" data-rec-ativo="${r.id}" data-v="${r.ativo ? 'nao' : 'sim'}">${r.ativo ? 'Desativar' : 'Reativar'}</button>` : ''}</header>
      ${doDia.length ? `<ul class="si-slots">${doDia.map((b) => `<li class="${b.minha ? 'minha' : ''}"><span class="sp-quando">${hora(b.inicio)}–${hora(b.fim)}</span><span>${esc(b.titulo)} <small class="muted">${esc(b.por)}</small></span>
        ${b.minha || admin() ? `<button type="button" class="sm" data-cancelar-res="${b.id}">Cancelar</button>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Livre o dia todo.</p>'}</div>`;
  }).join('') : `<p class="muted estado-vazio">Nenhuma sala ou equipamento cadastrado${admin() ? '' : ' (o administrador cadastra)'}.</p>`;
}

// ------------------------------------------------------------------ chamados (ADR-413 a ADR-416)
async function desenharChamados() {
  const { chamados } = await G.api('GET', `/internal/requests?situacao=${$('#siChSit').value}`);
  $('#siChamados').innerHTML = chamados.length ? chamados.map((c) => `<article class="eq-com rt-oc grav-${c.prioridade}${['concluido', 'cancelado'].includes(c.situacao) ? ' lido' : ''}">
      <header><span class="eq-prio">${esc(c.prioridade)}</span><b>${CAT[c.categoria]} · ${esc(c.setor)}</b>
        <small class="muted">${esc(c.por)} · ${quando(c.em)} · ${SIT[c.situacao]}${c.atendente ? ` (${esc(c.atendente)})` : ''}</small>
        ${['aberto', 'em_atendimento'].includes(c.situacao) ? `<span class="si-prazo${c.atrasado ? ' atrasado' : ''}">${c.atrasado ? 'fora do prazo' : 'prazo'} ${quando(c.prazo)}</span>` : ''}</header>
      <p>${esc(c.descricao)}</p>
      ${c.nota ? `<p class="small">${c.situacao === 'cancelado' ? 'Cancelado' : 'Solução'}: ${esc(c.nota)} <small class="muted">(${esc(c.encerrado_por)})</small></p>` : ''}
      ${c.avaliacao ? `<p class="small">Avaliação: ${'★'.repeat(c.avaliacao)}${'☆'.repeat(5 - c.avaliacao)}${c.comentario ? ` — ${esc(c.comentario)}` : ''}</p>` : ''}
      <div class="eq-acoes">
        ${c.situacao === 'aberto' ? `<button type="button" class="sm primary" data-assumir-ch="${c.id}">Assumir</button>` : ''}
        ${c.situacao === 'em_atendimento' && (c.atendendo || admin()) ? `<button type="button" class="sm primary" data-concluir-ch="${c.id}">Concluir</button>` : ''}
        ${['aberto', 'em_atendimento'].includes(c.situacao) && (c.meu || admin()) ? `<button type="button" class="sm" data-cancelar-ch="${c.id}">Cancelar</button>` : ''}
        ${c.situacao === 'concluido' && c.meu && !c.avaliacao ? `<span class="si-estrelas" role="group" aria-label="Avaliar o atendimento">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-avaliar="${c.id}" data-n="${n}" title="${n} de 5">★</button>`).join('')}</span>` : ''}
      </div></article>`).join('') : '<p class="muted estado-vazio">Nenhum chamado.</p>';
}

// ------------------------------------------------------------------ malote (ADR-417, ADR-418)
async function desenharMalotes() {
  const busca = $('#siMalBusca').value.trim();
  const { malotes, horas_limite } = await G.api('GET', `/internal/dispatches?situacao=${$('#siMalSit').value}${busca ? `&busca=${encodeURIComponent(busca)}` : ''}`);
  $('#siMalotes').innerHTML = malotes.length ? `<table><thead><tr><th>Código</th><th>De → para</th><th>Conteúdo</th><th>Enviado</th><th>Recebimento</th></tr></thead><tbody>
    ${malotes.map((m) => `<tr${m.atrasado ? ' class="rt-atrasada"' : ''}><td><button type="button" class="ex-copiar" data-copiar="${esc(m.codigo)}">${esc(m.codigo)}</button></td>
      <td>${esc(m.origem)} → <b>${esc(m.destino)}</b></td><td>${esc(m.descricao)}${m.quantidade > 1 ? ` (${m.quantidade})` : ''}</td><td>${quando(m.enviado_em)}<br><small class="muted">${esc(m.enviado_por)}</small></td>
      <td>${m.recebido_em ? `<span class="sp-ok">✓ ${esc(m.recebido_por)}</span><br><small class="muted">${quando(m.recebido_em)}</small>`
        : `${m.atrasado ? `<span class="rt-falha small">há mais de ${horas_limite} h</span> ` : ''}<button type="button" class="sm primary" data-receber="${m.id}">Receber</button>`}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nenhuma remessa.</p>';
}

const atualizar = () => Promise.all([resumo(), desenharReservas(), desenharChamados(), desenharMalotes()]).catch(erro);
const enviar = (sel, fn) => $(sel).addEventListener('submit', async (ev) => { ev.preventDefault(); try { await fn(ev.target); ev.target.reset(); await atualizar(); } catch (e) { erro(e); } });
const isoLocal = (dia, hhmm) => new Date(`${dia}T${hhmm}:00`).toISOString();

/** Carrega a aba "Serviços internos" (data-tab="servicos"). */
export async function carregarServicos() {
  if (!G) return;
  const sec = $('#tab-servicos');
  sec.querySelectorAll('[data-so-admin]').forEach((x) => { x.hidden = !admin(); });
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    $('#siData').value = hojeLocal();
    enviar('#siRecForm', (f) => G.api('POST', '/internal/resources', { nome: f.nome.value, tipo: f.tipo.value, ...(f.capacidade.value ? { capacidade: Number(f.capacidade.value) } : {}),
      ...(f.obs.value.trim() ? { obs: f.obs.value } : {}) }).then(() => G.toast('Cadastrado.')));
    enviar('#siResForm', (f) => {
      const dia = $('#siData').value || hojeLocal();
      return G.api('POST', '/internal/bookings', { recurso_id: f.recurso.value, titulo: f.titulo.value, inicio: isoLocal(dia, f.inicio.value), fim: isoLocal(dia, f.fim.value) })
        .then(() => G.toast('Reserva feita.'));
    });
    enviar('#siChForm', (f) => G.api('POST', '/internal/requests', { categoria: f.categoria.value, prioridade: f.prioridade.value, setor: f.setor.value, descricao: f.descricao.value })
      .then((r) => G.toast(`Chamado aberto. Prazo: ${quando(r.prazo)}.`)));
    enviar('#siMalForm', (f) => G.api('POST', '/internal/dispatches', { origem: f.origem.value, destino: f.destino.value, descricao: f.descricao.value, quantidade: Number(f.quantidade.value || 1) })
      .then((r) => G.toast(`Remessa ${r.codigo} registrada. Anote o código no envelope.`)));
    $('#siData').onchange = () => desenharReservas().catch(erro);
    $('#siChSit').onchange = () => desenharChamados().catch(erro);
    $('#siMalSit').onchange = () => desenharMalotes().catch(erro);
    let t = null; $('#siMalBusca').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => desenharMalotes().catch(erro), 250); });
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.closest('form')) return;
      const d = b.dataset;
      try {
        if (d.recAtivo) await G.api('PATCH', `/internal/resources/${d.recAtivo}`, { ativo: d.v === 'sim' });
        else if (d.cancelarRes) { if (!confirm('Cancelar esta reserva?')) return; await G.api('POST', `/internal/bookings/${d.cancelarRes}/cancel`, {}); }
        else if (d.assumirCh) await G.api('POST', `/internal/requests/${d.assumirCh}/assume`, {});
        else if (d.concluirCh) { const n = prompt('O que foi feito (solução)?'); if (!n) return; await G.api('POST', `/internal/requests/${d.concluirCh}/close`, { nota: n }); }
        else if (d.cancelarCh) { const m = prompt('Motivo do cancelamento:'); if (!m) return; await G.api('POST', `/internal/requests/${d.cancelarCh}/cancel`, { motivo: m }); }
        else if (d.avaliar) { await G.api('POST', `/internal/requests/${d.avaliar}/rate`, { nota: Number(d.n) }); G.toast('Obrigado pela avaliação.'); }
        else if (d.receber) { const q = prompt('Recebido por (nome):'); if (!q) return; await G.api('POST', `/internal/dispatches/${d.receber}/receive`, { recebido_por: q }); }
        else return;
        await atualizar();
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarServicos({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('servicos') && api('GET', '/internal/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 300_000);
  const ir = () => document.querySelector('#tabs button[data-tab="servicos"]')?.click();
  return [
    { id: 'chamado', titulo: 'Abrir chamado interno', sub: 'TI, copa, serviços gerais, transporte de documentos', icone: 'conversa', rodar: () => { ir(); setTimeout(() => $('#siChForm [name=descricao]')?.focus(), 400); } },
    { id: 'reservar', titulo: 'Reservar sala ou equipamento', icone: 'agenda', rodar: () => { ir(); setTimeout(() => $('#siResForm [name=titulo]')?.focus(), 400); } },
    { id: 'malote', titulo: 'Malote de documentos', sub: 'Enviar ou receber remessa', icone: 'caixa', rodar: ir },
  ];
}
