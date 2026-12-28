// Croft — necrotério, elevadores e intérpretes (ADR-491 a ADR-500).
import { noPlano } from './menu.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const quando = (t) => (t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const $ = (s, r = document) => r.querySelector(s);
const DESTINO = { funeraria: 'funerária', iml: 'IML', svo: 'SVO' };
const TIPO_ELV = { social: 'social', maca: 'de maca', carga: 'de carga' };
const SIT_ELV = { operando: 'operando', parado: 'PARADO', interditado: 'INTERDITADO' };
const OCORR = { pessoa_presa: 'PESSOA PRESA', parado: 'Parado', falha_porta: 'Falha na porta', desnivelamento: 'Desnivelamento', ruido: 'Ruído', outro: 'Outro' };
const MANUT = { preventiva: 'preventiva', corretiva: 'corretiva', inspecao_anual: 'inspeção anual' };
const IDIOMA = { libras: 'Libras', ingles: 'Inglês', espanhol: 'Espanhol', frances: 'Francês', italiano: 'Italiano', arabe: 'Árabe', chines: 'Chinês', guarani: 'Guarani', outro: 'Outro' };
const CONTEXTO = { consulta: 'consulta', exame: 'exame', internacao: 'internação', consentimento: 'consentimento', alta: 'alta', outro: 'outro' };
const MODAL = { presencial: 'presencial', video: 'vídeo', telefone: 'telefone' };
const TIPO_INT = { profissional: 'profissional', equipe_bilingue: 'da equipe', voluntario: 'voluntário', familiar: 'familiar' };

let G = null;
const pac = { corpo: null, int: null };
const erro = (e) => G.toast(e.message, true);
const papel = () => G.getMe()?.papel;
const admin = () => papel() === 'admin';
const opera = () => ['admin', 'recepcao'].includes(papel());

// ------------------------------------------------------------------ resumo e contador (ADR-500)
async function resumo() {
  const r = await G.api('GET', '/building-care/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#agResumo').innerHTML = chip(r.pessoas_presas, 'pessoa(s) presa(s) em elevador', 'alerta') + chip(r.elevadores_operando, 'elevador(es) operando')
    + chip(r.elevadores_parados, 'parado(s)', 'alerta') + chip(r.elevadores_interditados, 'interditado(s)', 'aviso') + chip(r.preventivas_vencidas, 'preventiva(s) vencida(s)', 'aviso')
    + chip(r.corpos_guardados, 'no necrotério') + chip(r.corpos_demorados, 'há mais de 24 h', 'alerta')
    + chip(r.interpretes_hoje, 'intérprete(s) hoje') + chip(r.interpretes_sem_confirmacao, 'sem intérprete confirmado', 'alerta');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="apoiogeral"]'); if (!nav) return;
  nav.querySelector('.ag-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont ag-cont tom-alerta" data-n="${n > 99 ? '99+' : n}" title="Elevador parado ou com pessoa presa, corpo há mais de 24 h e intérprete sem confirmação"></span>`);
}

// ------------------------------------------------------------------ paciente (necrotério e intérprete)
async function buscarPaciente(qual, termo) {
  const box = $(`#ag${qual}Lista`);
  if (termo.trim().length < 2) { box.innerHTML = ''; return; }
  const { pacientes } = await G.api('GET', `/patients?busca=${encodeURIComponent(termo.trim())}`);
  box.innerHTML = pacientes.slice(0, 6).map((p) => `<button type="button" class="sm" data-pac="${p.id}" data-qual="${qual}" data-nome="${esc(p.nome)}" data-pront="${esc(p.prontuario)}">${esc(p.nome)} · ${esc(p.prontuario)}</button>`).join('')
    || '<small class="muted">Nenhum paciente.</small>';
}
function escolher(qual, p) {
  pac[qual === 'Corpo' ? 'corpo' : 'int'] = p;
  $(`#ag${qual}Escolhido`).innerHTML = p ? `Paciente: <b>${esc(p.nome)}</b> · prontuário ${esc(p.prontuario)} <button type="button" class="link small" data-pac-limpar="${qual}">trocar</button>` : '';
  $(`#ag${qual}Busca`).hidden = !!p; $(`#ag${qual}Lista`).innerHTML = '';
  if (!p) $(`#ag${qual}Busca`).value = '';
}

// ------------------------------------------------------------------ necrotério (ADR-491 a ADR-493)
async function desenharNecroterio() {
  const { guardados, liberados } = await G.api('GET', '/building-care/morgue');
  $('#agCorpos').innerHTML = guardados.length ? `<table><thead><tr><th>Gaveta</th><th>Paciente</th><th>Entrada</th><th>Conferência</th><th></th></tr></thead><tbody>
    ${guardados.map((g) => `<tr class="${g.demorado ? 'ag-demorado' : ''}"><td><b>${esc(g.gaveta)}</b><br><small class="muted">${esc(g.codigo)}</small></td>
      <td>${esc(g.paciente)}<br><small class="muted">prontuário ${esc(g.prontuario)} · óbito ${dataBR(g.data_obito)}</small>${g.pertences ? `<br><small>Pertences: ${esc(g.pertences)}</small>` : ''}</td>
      <td>${quando(g.entrada)}<br><small class="${g.demorado ? 'rt-falha' : 'muted'}">${g.horas} h</small></td><td><small>${esc(g.recebido_por)}<br>testemunha: ${esc(g.testemunha)}</small></td>
      <td>${opera() ? `<button type="button" class="sm primary" data-liberar-corpo="${g.id}" data-nome="${esc(g.paciente)}" data-pront="${esc(g.prontuario)}">Liberar</button>` : ''}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nenhum corpo no necrotério.</p>';
  $('#agLiberados').innerHTML = liberados.length ? `<ul class="sp-lista">${liberados.map((l) => `<li><span class="sp-quando">${quando(l.em)}</span> ${esc(l.codigo)} ${esc(l.paciente)}
      <small class="muted">${DESTINO[l.destino]}${l.funeraria ? ` · ${esc(l.funeraria)}` : ''} · retirado por ${esc(l.responsavel)}</small></li>`).join('')}</ul>` : '';
}
function abrirLiberacao(d) {
  const f = $('#agLibForm'); f.reset(); f.dataset.id = d.liberarCorpo;
  $('#agLibQuem').innerHTML = `Liberar <b>${d.nome}</b> · prontuário ${d.pront}`;
  trocarDestino(); $('#agLibDlg').showModal();
}
function trocarDestino() {
  const f = $('#agLibForm'); const fun = f.destino.value === 'funeraria';
  f.querySelectorAll('[data-fun]').forEach((x) => { x.hidden = !fun; x.querySelectorAll('input').forEach((i) => { i.required = fun; }); });
  f.querySelectorAll('[data-guia]').forEach((x) => { x.hidden = fun; x.querySelectorAll('input').forEach((i) => { i.required = !fun; }); });
}

// ------------------------------------------------------------------ elevadores (ADR-494 a ADR-496)
async function desenharElevadores() {
  const { elevadores } = await G.api('GET', '/building-care/elevators');
  const sel = $('#agElvSel'); const atual = sel.value;
  sel.innerHTML = elevadores.map((e) => `<option value="${e.id}">${esc(e.codigo)} · ${esc(e.local)}</option>`).join('') || '<option value="">Cadastre o elevador</option>';
  if (atual) sel.value = atual;
  $('#agElevadores').innerHTML = elevadores.length ? `<div class="ag-elvs">${elevadores.map((e) => `<div class="ag-elv ${e.situacao}${e.pessoa_presa ? ' presa' : ''}">
      <header><b>${esc(e.codigo)}</b> <small class="muted">${esc(e.local)} · ${TIPO_ELV[e.tipo]}</small>
        <span class="gd-sit ${e.situacao === 'operando' ? 'em_dia' : e.situacao === 'parado' ? 'vencido' : 'a_vencer'}">${SIT_ELV[e.situacao]}</span></header>
      ${e.obs ? `<p class="small">${esc(e.obs)}</p>` : ''}
      <p class="small">Preventiva: ${e.ultima_preventiva ? dataBR(e.ultima_preventiva) : '—'}${e.preventiva_vencida ? ' <span class="rt-falha">vencida</span>' : ''}
        · Inspeção anual: ${e.ultima_inspecao ? dataBR(e.ultima_inspecao) : '—'}${e.inspecao_vencida ? ' <span class="rt-falha">vencida</span>' : ''}</p>
      ${e.ocorrencias.map((o) => `<p class="small ag-ocorr ${o.tipo}"><b>${OCORR[o.tipo]}</b> desde ${quando(o.em)}${o.obs ? ` · ${esc(o.obs)}` : ''}
        ${opera() ? ` <button type="button" class="sm" data-resolver="${o.id}">Resolver</button>` : ''}</p>`).join('')}
      <div class="eq-acoes"><button type="button" class="sm" data-ocorrencia="${e.id}" data-cod="${esc(e.codigo)}">Ocorrência</button>
        ${admin() ? `<button type="button" class="sm" data-interdicao="${e.id}" data-acao="${e.situacao === 'interditado' ? 'liberar' : 'interditar'}">${e.situacao === 'interditado' ? 'Liberar' : 'Interditar'}</button>` : ''}
        <button type="button" class="sm" data-hist-elv="${e.id}">Histórico</button></div><div class="ag-hist" data-hist-de="${e.id}"></div></div>`).join('')}</div>`
    : '<p class="muted estado-vazio">Nenhum elevador cadastrado.</p>';
}

// ------------------------------------------------------------------ intérpretes (ADR-497 a ADR-499)
async function desenharInterpretes() {
  const { pendentes, indicadores: i } = await G.api('GET', '/building-care/interpreters');
  $('#agIntInd').textContent = `30 dias: ${i.realizados_30d} atendimento(s), ${i.minutos_30d} min${i.nao_realizados_30d ? `, ${i.nao_realizados_30d} não realizado(s)` : ''}`;
  $('#agInterpretes').innerHTML = pendentes.length ? `<ul class="sp-lista">${pendentes.map((p) => `<li class="${p.sem_interprete_proximo ? 'ag-demorado' : ''}"><span class="sp-quando">${quando(p.quando)}</span>
      <b>${p.idioma === 'outro' ? esc(p.idioma_outro) : IDIOMA[p.idioma]}</b> · ${esc(p.paciente)} <small class="muted">${CONTEXTO[p.contexto]} · ${MODAL[p.modalidade]} · ${esc(p.local)} · ${esc(p.codigo)}</small>
      ${p.interprete ? `<span class="sp-ok">${esc(p.interprete)} (${TIPO_INT[p.tipo]})</span>` : `<span class="${p.sem_interprete_proximo ? 'rt-falha' : 'muted'}">sem intérprete</span>`}
      ${opera() ? `<span class="eq-acoes"><button type="button" class="sm${p.interprete ? '' : ' primary'}" data-confirmar="${p.id}" data-ctx="${p.contexto}">${p.interprete ? 'Trocar' : 'Confirmar'}</button>
        ${p.interprete ? `<button type="button" class="sm primary" data-realizado="${p.id}">Realizado</button>` : ''}
        <button type="button" class="sm" data-fechar-int="${p.id}" data-acao="nao_realizado">Não realizado</button><button type="button" class="sm" data-fechar-int="${p.id}" data-acao="cancelar">Cancelar</button></span>` : ''}</li>`).join('')}</ul>`
    : '<p class="muted estado-vazio">Nenhum pedido pendente.</p>';
}

const atualizar = () => Promise.all([resumo(), desenharNecroterio(), desenharElevadores(), desenharInterpretes()]).catch(erro);
const enviar = (sel, fn, manter = false) => $(sel).addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try { await fn(ev.target); if (!manter) { ev.target.reset(); ev.target.querySelectorAll('[data-padrao]').forEach((x) => { x.value = x.dataset.padrao; }); } await atualizar(); } catch (e) { erro(e); }
});
const opc = (v) => (String(v ?? '').trim() ? String(v).trim() : undefined);
const localISO = (v) => new Date(v).toISOString();

/** Carrega a aba "Necrotério, elevadores e intérpretes" (data-tab="apoiogeral"). */
export async function carregarApoioGeral() {
  if (!G) return;
  const sec = $('#tab-apoiogeral');
  sec.querySelectorAll('[data-so-opera]').forEach((x) => { x.hidden = !opera(); });
  sec.querySelectorAll('[data-so-admin]').forEach((x) => { x.hidden = !admin(); });
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    const hoje = new Date().toLocaleDateString('en-CA');
    $('#agManForm [name=data]').dataset.padrao = $('#agManForm [name=data]').value = hoje;
    const daqui = new Date(Date.now() + 3600_000); daqui.setMinutes(0, 0, 0);
    const iso = new Date(daqui.getTime() - daqui.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    $('#agIntForm [name=quando]').dataset.padrao = $('#agIntForm [name=quando]').value = iso;
    for (const q of ['Corpo', 'Int']) {
      let t;
      $(`#ag${q}Busca`).addEventListener('input', (ev) => { clearTimeout(t); t = setTimeout(() => buscarPaciente(q, ev.target.value).catch(erro), 300); });
    }
    $('#agIntForm [name=idioma]').addEventListener('change', (ev) => { const o = $('#agIntForm [name=idioma_outro]'); o.hidden = ev.target.value !== 'outro'; o.required = !o.hidden; });
    $('#agLibForm [name=destino]').addEventListener('change', trocarDestino);
    $('#agLibCancelar').addEventListener('click', () => $('#agLibDlg').close());
    enviar('#agCorpoForm', async (f) => {
      if (!pac.corpo) throw new Error('Escolha o paciente');
      const r = await G.api('POST', '/building-care/morgue', { paciente_id: pac.corpo.id, gaveta: f.gaveta.value, pulseiras_conferidas: f.pulseiras.checked,
        testemunha: f.testemunha.value, pertences: opc(f.pertences.value) });
      G.toast(`${r.codigo}: guardado na gaveta ${f.gaveta.value}.`); escolher('Corpo', null);
    });
    enviar('#agLibForm', async (f) => {
      const fun = f.destino.value === 'funeraria';
      const r = await G.api('POST', `/building-care/morgue/${f.dataset.id}/release`, { destino: f.destino.value, conferido_nome_prontuario: f.conferido.checked,
        responsavel: f.responsavel.value, relacao: f.relacao.value, doc_final: opc(f.doc_final.value), funeraria: fun ? f.funeraria.value : undefined,
        declaracao_obito: fun ? f.declaracao_obito.value : undefined, guia: fun ? undefined : f.guia.value });
      $('#agLibDlg').close(); G.toast(`Corpo liberado após ${r.horas} h.`);
    });
    enviar('#agElvForm', (f) => G.api('POST', '/building-care/elevators', { codigo: f.codigo.value, local: f.local.value, tipo: f.tipo.value }).then(() => G.toast('Elevador cadastrado.')));
    enviar('#agManForm', (f) => G.api('POST', `/building-care/elevators/${$('#agElvSel').value}/maintenance`, { tipo: f.tipo.value, data: f.data.value, tecnico: f.tecnico.value,
      ok: f.ok.value === 'sim', obs: opc(f.obs.value) }).then(() => G.toast('Manutenção registrada.')));
    enviar('#agIntForm', async (f) => {
      if (!pac.int) throw new Error('Escolha o paciente');
      const r = await G.api('POST', '/building-care/interpreters', { paciente_id: pac.int.id, idioma: f.idioma.value, idioma_outro: f.idioma.value === 'outro' ? f.idioma_outro.value : undefined,
        modalidade: f.modalidade.value, contexto: f.contexto.value, quando: localISO(f.quando.value), local: f.local.value });
      G.toast(`Pedido ${r.codigo} registrado.`); escolher('Int', null); f.idioma_outro.hidden = true;
    });
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.type === 'submit' || b.closest('form')) return;
      const d = b.dataset;
      try {
        if (d.pac) { escolher(d.qual, { id: d.pac, nome: d.nome, prontuario: d.pront }); return; }
        if (d.pacLimpar) { escolher(d.pacLimpar, null); $(`#ag${d.pacLimpar}Busca`).focus(); return; }
        if (d.liberarCorpo) { abrirLiberacao(d); return; }
        if (d.histElv) {
          const box = sec.querySelector(`[data-hist-de="${d.histElv}"]`);
          if (box.innerHTML) { box.innerHTML = ''; return; }
          const h = await G.api('GET', `/building-care/elevators/${d.histElv}/history`);
          box.innerHTML = `<ul class="sp-lista">${[...h.manutencoes.map((m) => `<li><span class="sp-quando">${dataBR(m.data)}</span> ${MANUT[m.tipo]} · ${esc(m.tecnico)}${m.empresa ? ` (${esc(m.empresa)})` : ''} · ${m.ok ? '<span class="sp-ok">ok</span>' : `<span class="rt-falha">${esc(m.obs)}</span>`}</li>`),
            ...h.ocorrencias.map((o) => `<li><span class="sp-quando">${quando(o.em)}</span> ${OCORR[o.tipo]}${o.solucao ? ` · resolvida: ${esc(o.solucao)}` : ' · aberta'}</li>`)].join('') || '<li class="muted">Sem histórico.</li>'}</ul>`;
          return;
        }
        if (d.ocorrencia) {
          const chaves = Object.keys(OCORR);
          const r = prompt(`Ocorrência no elevador ${d.cod}:\n${chaves.map((k, i) => `${i + 1} ${OCORR[k]}`).join('\n')}`, '2'); if (!r) return;
          const tipo = chaves[Number(r.trim()) - 1]; if (!tipo) return;
          const obs = prompt('Detalhes (opcional, obrigatório em "Outro"):', '') ?? '';
          const x = await G.api('POST', `/building-care/elevators/${d.ocorrencia}/incidents`, { tipo, obs: opc(obs) });
          G.toast(x.urgente ? 'PESSOA PRESA: acione a empresa de manutenção e a brigada agora.' : 'Ocorrência registrada.', x.urgente);
        } else if (d.resolver) { const s = prompt('O que foi feito?'); if (!s) return; await G.api('POST', `/building-care/elevator-incidents/${d.resolver}/resolve`, { solucao: s }); }
        else if (d.interdicao) { const m = prompt(d.acao === 'interditar' ? 'Motivo da interdição:' : 'Liberação: o que foi conferido?'); if (!m) return; await G.api('POST', `/building-care/elevators/${d.interdicao}/lock`, { acao: d.acao, motivo: m }); }
        else if (d.confirmar) {
          const nomeI = prompt('Nome do intérprete:'); if (!nomeI) return;
          const tipos = Object.keys(TIPO_INT);
          const t = prompt(`Tipo:\n${tipos.map((k, i) => `${i + 1} ${TIPO_INT[k]}`).join('\n')}${['consentimento', 'alta'].includes(d.ctx) ? '\n(consentimento e alta: só profissional ou da equipe)' : ''}`, '1'); if (!t) return;
          await G.api('POST', `/building-care/interpreters/${d.confirmar}/confirm`, { interprete: nomeI, tipo: tipos[Number(t.trim()) - 1] ?? 'x' }); G.toast('Intérprete confirmado.');
        } else if (d.realizado) { const m = prompt('Duração em minutos:', '30'); if (!m) return; await G.api('POST', `/building-care/interpreters/${d.realizado}/close`, { acao: 'realizado', minutos: Number(m) }); }
        else if (d.fecharInt) { const o = prompt('Motivo:'); if (!o) return; await G.api('POST', `/building-care/interpreters/${d.fecharInt}/close`, { acao: d.acao, obs: o }); }
        else return;
        await atualizar();
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarApoioGeral({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('apoiogeral') && api('GET', '/building-care/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 900_000);
  const ir = (foco) => { document.querySelector('#tabs button[data-tab="apoiogeral"]')?.click(); if (foco) setTimeout(() => $(foco)?.focus(), 400); };
  return [
    { id: 'elevador', titulo: 'Elevador: registrar ocorrência ou manutenção', icone: 'alerta', rodar: () => ir('#agElevadores button') },
    { id: 'necroterio', titulo: 'Necrotério: entrada e liberação do corpo', icone: 'pasta', rodar: () => ir('#agCorpoBusca') },
    { id: 'interprete', titulo: 'Pedir intérprete (Libras ou idioma)', icone: 'pessoa', rodar: () => ir('#agIntBusca') },
  ];
}
