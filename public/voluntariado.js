// Croft — voluntariado, refeitório da equipe e empréstimo de itens (ADR-470 a ADR-479).
import { noPlano } from './menu.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const horaBR = (t) => (t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
const quando = (t) => (t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const semana = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' });
const $ = (s, r = document) => r.querySelector(s);
const AREA = { acolhimento: 'Acolhimento', recreacao: 'Recreação', leitura: 'Leitura', capelania: 'Capelania', beleza_autoestima: 'Beleza e autoestima', artesanato: 'Artesanato', apoio_familia: 'Apoio à família' };
const REF = { cafe: 'Café', almoco: 'Almoço', jantar: 'Jantar', ceia: 'Ceia' };
const TIPO = { cadeira_rodas: 'Cadeira de rodas', andador: 'Andador', muleta: 'Muleta', cobertor: 'Cobertor', travesseiro: 'Travesseiro', carregador: 'Carregador', cadeira_acompanhante: 'Cadeira do acompanhante', outro: 'Outro' };
const SIT_ITEM = { disponivel: 'disponível', emprestado: 'emprestado', manutencao: 'em manutenção', inativo: 'fora de uso' };
const SIT_INSC = { inscrito: 'inscrito', presente: 'presente', concluido: 'concluído', falta: 'falta' };

let G = null;
const erro = (e) => G.toast(e.message, true);
const papel = () => G.getMe()?.papel;
const admin = () => papel() === 'admin';
const opera = () => ['admin', 'recepcao'].includes(papel());
let VOLS = [];

// ------------------------------------------------------------------ resumo e contador (ADR-479)
async function resumo() {
  const r = await G.api('GET', '/support/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#vrResumo').innerHTML = chip(r.refeicoes_hoje, 'refeição(ões) hoje') + chip(r.voluntarios_ativos, 'voluntário(s)') + chip(r.termos_vencidos, 'termo(s) vencido(s)', 'alerta')
    + chip(r.termos_a_vencer, 'termo(s) a vencer', 'aviso') + chip(r.turnos_hoje, 'turno(s) hoje') + chip(r.vagas_7_dias, 'vaga(s) nos próximos 7 dias', 'aviso')
    + chip(r.emprestimos_abertos, 'empréstimo(s)') + chip(r.emprestimos_atrasados, 'atrasado(s)', 'alerta') + chip(r.itens_manutencao, 'item(ns) em manutenção', 'aviso');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="voluntarios"]'); if (!nav) return;
  nav.querySelector('.vr-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont vr-cont tom-alerta" data-n="${n > 99 ? '99+' : n}" title="Empréstimos atrasados e termos de voluntário vencidos"></span>`);
}

// ------------------------------------------------------------------ refeitório (ADR-474 a ADR-476)
async function desenharRefeitorio() {
  const p = await G.api('GET', '/support/meals');
  $('#vrAgora').textContent = p.agora ? `Servindo agora: ${REF[p.agora]}` : 'Fora do horário de refeição';
  $('#vrRefeicoes').innerHTML = p.refeicoes.map((r) => `<div class="vr-ref${r.refeicao === p.agora ? ' agora' : ''}"><small>${REF[r.refeicao]} · ${r.janela}</small><b>${r.servidas}</b>
      <small class="muted">${r.previsao ? `previsão ${r.previsao}` : 'sem histórico'}${r.convidados ? ` · ${r.convidados} convidado(s)` : ''}</small></div>`).join('');
  $('#vrSetores').innerHTML = p.por_setor.length ? p.por_setor.map((s) => `<span class="rt-chip"><b>${s.servidas}</b> ${esc(s.setor)}</span>`).join('') : '';
  $('#vrUltimas').innerHTML = p.ultimas.length ? `<ul class="sp-lista">${p.ultimas.map((u) => `<li><span class="sp-quando">${horaBR(u.em)}</span> ${esc(u.pessoa)} <small class="muted">${esc(u.setor)} · ${REF[u.refeicao]}${u.convidado ? ' · convidado' : ''}${u.fora_do_horario ? ' · fora do horário' : ''}</small></li>`).join('')}</ul>` : '';
}
async function registrarCracha(f) {
  const r = await G.api('POST', '/support/meals', { cracha: f.cracha.value });
  $('#vrRefRes').innerHTML = `<div class="fc-veredito ok" role="status"><b>✓ ${REF[r.refeicao]}</b><span>${esc(r.pessoa)} · ${esc(r.setor)}</span></div>`;
}

// ------------------------------------------------------------------ voluntários e turnos (ADR-470 a ADR-473)
async function desenharVoluntarios() {
  const { voluntarios } = await G.api('GET', '/support/volunteers'); VOLS = voluntarios;
  const rot = { vencido: 'termo vencido', a_vencer: 'termo a vencer', em_dia: 'termo em dia' };
  $('#vrVoluntarios').innerHTML = voluntarios.length ? `<table><thead><tr><th>Voluntário</th><th>Áreas</th><th>Termo</th><th>Horas no ano</th><th></th></tr></thead><tbody>
    ${voluntarios.map((v) => `<tr><td>${esc(v.nome)}${v.faltas_90d ? `<br><small class="rt-falha">${v.faltas_90d} falta(s) em 90 dias</small>` : ''}</td><td class="small">${v.areas.map((a) => AREA[a]).join(', ')}</td>
      <td>até ${dataBR(v.termo_valido_ate)} <span class="gd-sit ${v.termo === 'vencido' ? 'vencido' : v.termo}">${rot[v.termo]}</span></td><td>${v.horas_ano} h</td>
      <td>${opera() ? `<div class="eq-acoes"><button type="button" class="sm" data-renovar="${v.id}">Renovar termo</button><button type="button" class="sm" data-inativar="${v.id}">Inativar</button></div>` : ''}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nenhum voluntário cadastrado.</p>';
}
async function desenharTurnos() {
  const { turnos, hoje } = await G.api('GET', '/support/shifts');
  if (!turnos.length) { $('#vrTurnos').innerHTML = '<p class="muted estado-vazio">Nenhum turno nas próximas duas semanas.</p>'; return; }
  const dias = [...new Set(turnos.map((t) => t.data))];
  $('#vrTurnos').innerHTML = dias.map((d) => `<div class="vr-dia"><h4>${semana(d)} ${dataBR(d)}${d === hoje ? ' · hoje' : ''}</h4>${turnos.filter((t) => t.data === d).map((t) => {
    const aptos = VOLS.filter((v) => v.areas.includes(t.area) && v.termo_valido_ate >= t.data && !t.inscritos.some((i) => i.voluntario_id === v.id));
    return `<div class="vr-turno${t.cancelado ? ' cancelado' : ''}"><header><b>${t.inicio}–${t.fim}</b> ${AREA[t.area]} <small class="muted">${esc(t.local)}</small>
        <span class="vr-vagas ${t.livres ? '' : 'cheio'}">${t.cancelado ? 'cancelado' : `${t.livres} vaga(s) de ${t.vagas}`}</span>
        ${opera() && !t.cancelado ? `<button type="button" class="link small" data-cancelar-turno="${t.id}">cancelar</button>` : ''}</header>
      <ul>${t.inscritos.map((i) => `<li>${esc(i.nome)} <small class="muted">${SIT_INSC[i.situacao]}${i.entrada ? ` · entrou ${horaBR(i.entrada)}` : ''}${i.saida ? ` · saiu ${horaBR(i.saida)}` : ''}</small>
          <span class="eq-acoes">${i.situacao === 'inscrito' && d === hoje ? `<button type="button" class="sm primary" data-pres="entrada" data-insc="${i.id}">Entrada</button>` : ''}
          ${i.situacao === 'presente' ? `<button type="button" class="sm" data-pres="saida" data-insc="${i.id}">Saída</button>` : ''}
          ${i.situacao === 'inscrito' && d <= hoje ? `<button type="button" class="sm" data-pres="falta" data-insc="${i.id}">Falta</button>` : ''}
          ${i.situacao === 'inscrito' && d >= hoje && opera() ? `<button type="button" class="sm" data-pres="cancelar" data-insc="${i.id}">Cancelar</button>` : ''}</span></li>`).join('')}</ul>
      ${opera() && !t.cancelado && t.livres ? (aptos.length ? `<div class="eq-linha"><select data-insc-sel="${t.id}" aria-label="Voluntário">${aptos.map((v) => `<option value="${v.id}">${esc(v.nome)}</option>`).join('')}</select>
          <button type="button" class="sm" data-inscrever="${t.id}">Inscrever</button></div>` : '<small class="muted">Nenhum voluntário habilitado e com termo válido disponível.</small>') : ''}</div>`;
  }).join('')}</div>`).join('');
}

// ------------------------------------------------------------------ empréstimos (ADR-477, ADR-478)
async function desenharItens() {
  const { itens } = await G.api('GET', '/support/loan-items');
  $('#vrItens').innerHTML = itens.length ? `<div class="fc-arm-grade">${itens.map((i) => `<div class="fc-arm vr-item ${i.situacao}${i.atrasado ? ' atrasado' : ''}">
      <header><b>${esc(i.codigo)}</b> <small class="muted">${TIPO[i.tipo]}</small></header>${i.descricao ? `<small class="muted">${esc(i.descricao)}</small>` : ''}
      <p class="small">${i.situacao === 'emprestado' ? `${esc(i.responsavel)} <small class="muted">(${i.relacao}) · ${esc(i.local)}</small><br><small class="${i.atrasado ? 'rt-falha' : 'muted'}">${i.atrasado ? 'ATRASADO · ' : ''}devolver até ${quando(i.prazo)}</small>`
        : `<span class="${i.situacao === 'disponivel' ? 'sp-ok' : 'rt-falha'}">${SIT_ITEM[i.situacao]}</span>${i.obs ? `<br><small class="muted">${esc(i.obs)}</small>` : ''}`}</p>
      <div class="eq-acoes">${i.situacao === 'disponivel' ? `<button type="button" class="sm primary" data-emprestar="${i.id}" data-cod="${esc(i.codigo)}">Emprestar</button>` : ''}
        ${i.situacao === 'emprestado' ? `<button type="button" class="sm" data-devolver-item="${i.id}">Devolução</button>` : ''}
        ${admin() && i.situacao === 'manutencao' ? `<button type="button" class="sm" data-liberar="${i.id}">Liberar</button>` : ''}
        <button type="button" class="sm" data-hist-item="${i.id}" data-cod="${esc(i.codigo)}">Histórico</button></div></div>`).join('')}</div>` : '<p class="muted estado-vazio">Nenhum item cadastrado.</p>';
}

const atualizar = () => Promise.all([resumo(), desenharRefeitorio(), desenharVoluntarios().then(desenharTurnos), desenharItens()]).catch(erro);
const enviar = (sel, fn, manter = false) => $(sel).addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try { await fn(ev.target); if (!manter) { ev.target.reset(); ev.target.querySelectorAll('[data-padrao]').forEach((x) => { x.value = x.dataset.padrao; }); } await atualizar(); } catch (e) { erro(e); }
});
const opc = (v) => (String(v ?? '').trim() ? String(v).trim() : undefined);

/** Carrega a aba "Voluntários, refeitório e empréstimos" (data-tab="voluntarios"). */
export async function carregarVoluntariado() {
  if (!G) return;
  const sec = $('#tab-voluntarios');
  sec.querySelectorAll('[data-so-opera]').forEach((x) => { x.hidden = !opera(); });
  sec.querySelectorAll('[data-so-admin]').forEach((x) => { x.hidden = !admin(); });
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    const hoje = new Date().toLocaleDateString('en-CA'); const umAno = new Date(Date.now() + 364 * 86400000).toLocaleDateString('en-CA');
    const pad = (sel, v) => { $(sel).dataset.padrao = $(sel).value = v; };
    pad('#vrVolForm [name=termo_assinado_em]', hoje); pad('#vrVolForm [name=termo_valido_ate]', umAno); pad('#vrTurnoForm [name=data]', hoje);
    $('#vrRefForm').addEventListener('submit', async (ev) => {
      ev.preventDefault(); const f = ev.target;
      try { await registrarCracha(f); } catch (e) { $('#vrRefRes').innerHTML = `<div class="fc-veredito nao" role="status"><b>✕ Não registrado</b><span>${esc(e.message)}</span></div>`; }
      f.cracha.value = ''; f.cracha.focus(); resumo().catch(() => {}); desenharRefeitorio().catch(() => {});
    });
    enviar('#vrConvForm', (f) => G.api('POST', '/support/meals', { convidado: { nome: f.nome.value, setor: f.setor.value, motivo: f.motivo.value } }).then(() => G.toast('Refeição de convidado registrada.')));
    enviar('#vrVolForm', (f) => G.api('POST', '/support/volunteers', { nome: f.nome.value, areas: [...f.querySelectorAll('[name=areas]:checked')].map((x) => x.value),
      termo_assinado_em: f.termo_assinado_em.value, termo_valido_ate: f.termo_valido_ate.value }).then(() => G.toast('Voluntário cadastrado.')));
    enviar('#vrTurnoForm', (f) => G.api('POST', '/support/shifts', { area: f.area.value, local: f.local.value, data: f.data.value, inicio: f.inicio.value, fim: f.fim.value, vagas: Number(f.vagas.value) })
      .then(() => G.toast('Turno criado.')), true);
    enviar('#vrItemForm', (f) => G.api('POST', '/support/loan-items', { codigo: f.codigo.value, tipo: f.tipo.value, descricao: opc(f.descricao.value) }));
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.type === 'submit' || b.closest('form')) return;
      const d = b.dataset;
      try {
        if (d.renovar) {
          const ate = prompt('Novo termo assinado hoje. Válido até (AAAA-MM-DD, até 1 ano):', new Date(Date.now() + 364 * 86400000).toLocaleDateString('en-CA')); if (!ate) return;
          await G.api('POST', `/support/volunteers/${d.renovar}/term`, { termo_assinado_em: new Date().toLocaleDateString('en-CA'), termo_valido_ate: ate.trim() }); G.toast('Termo renovado.');
        } else if (d.inativar) { const m = prompt('Motivo da inativação:'); if (!m) return; await G.api('POST', `/support/volunteers/${d.inativar}/deactivate`, { motivo: m }); }
        else if (d.inscrever) { await G.api('POST', `/support/shifts/${d.inscrever}/signups`, { voluntario_id: sec.querySelector(`[data-insc-sel="${d.inscrever}"]`).value }); }
        else if (d.cancelarTurno) { if (!confirm('Cancelar o turno? As inscrições serão canceladas.')) return; await G.api('POST', `/support/shifts/${d.cancelarTurno}/cancel`, {}); }
        else if (d.pres) { await G.api('POST', `/support/signups/${d.insc}/attendance`, { acao: d.pres }); }
        else if (d.emprestar) {
          const quem = prompt(`Empréstimo de ${d.cod}.\nNome do responsável:`); if (!quem) return;
          const rels = ['paciente', 'acompanhante', 'visitante']; const rel = rels[Number(prompt('1 paciente · 2 acompanhante · 3 visitante', '2')) - 1]; if (!rel) return;
          const doc = prompt('4 últimos caracteres do documento:'); if (!doc) return;
          const local = prompt('Onde vai ficar (leito, sala, setor):'); if (!local) return;
          const horas = Number(prompt('Devolver em quantas horas?', '4')); if (!horas) return;
          const r = await G.api('POST', `/support/loan-items/${d.emprestar}/lend`, { responsavel: quem, relacao: rel, doc_final: doc, local, horas }); G.toast(`Emprestado até ${quando(r.prazo)}.`);
        } else if (d.devolverItem) {
          const ests = ['ok', 'danificado', 'nao_devolvido']; const est = ests[Number(prompt('Estado na devolução:\n1 em ordem · 2 danificado · 3 não devolvido (extraviado)', '1')) - 1]; if (!est) return;
          const obs = est === 'ok' ? undefined : prompt('Descreva o dano ou o que aconteceu:'); if (est !== 'ok' && !obs) return;
          const r = await G.api('POST', `/support/loan-items/${d.devolverItem}/return`, { estado: est, obs }); G.toast(`Devolução registrada: item ${SIT_ITEM[r.situacao]}.`);
        } else if (d.liberar) { const o = prompt('O que foi feito no reparo?'); if (!o) return; await G.api('POST', `/support/loan-items/${d.liberar}/release`, { obs: o }); }
        else if (d.histItem) {
          const { historico } = await G.api('GET', `/support/loan-items/${d.histItem}/history`);
          alert(`Item ${d.cod}\n\n` + (historico.length ? historico.map((h) => `${quando(h.de)} → ${h.ate ? quando(h.ate) : 'em aberto'} · ${h.responsavel} (${h.relacao}) · ${h.local}${h.estado ? ` · ${h.estado}` : ''}${h.obs ? ` (${h.obs})` : ''}`).join('\n') : 'Sem empréstimos.')); return;
        } else return;
        await atualizar();
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarVoluntariado({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('voluntarios') && api('GET', '/support/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 900_000);
  const ir = (foco) => { document.querySelector('#tabs button[data-tab="voluntarios"]')?.click(); if (foco) setTimeout(() => $(foco)?.focus(), 400); };
  return [
    { id: 'refeitorio', titulo: 'Refeitório: registrar refeição pelo crachá', icone: 'pessoa', rodar: () => ir('#vrRefForm [name=cracha]') },
    { id: 'voluntario', titulo: 'Voluntários e escala de turnos', icone: 'pessoa', rodar: () => ir('#vrTurnos') },
    { id: 'emprestimo', titulo: 'Emprestar cadeira de rodas ou item', icone: 'chave', rodar: () => ir('#vrItens') },
  ];
}
