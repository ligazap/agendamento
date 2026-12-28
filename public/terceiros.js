// Croft — prestadores terceirizados, obras com avaliação de risco (ICRA) e capelania (ADR-481 a ADR-490).
import { noPlano } from './menu.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const quando = (t) => (t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const $ = (s, r = document) => r.querySelector(s);
const SERVICO = { limpeza: 'Limpeza', manutencao: 'Manutenção', obras: 'Obras', seguranca: 'Segurança', alimentacao: 'Alimentação', engenharia_clinica: 'Engenharia clínica', ti: 'TI', outro: 'Outro' };
const MEDIDA = { minimizar_poeira: 'Minimizar poeira', recolocar_forro: 'Forro recolocado ao fim do dia', umidificar_superficies: 'Superfícies umedecidas', vedar_portas_dutos: 'Portas e dutos vedados',
  tapete_adesivo: 'Tapete adesivo na saída', barreira_rigida: 'Barreira rígida do piso ao teto', pressao_negativa: 'Pressão negativa (exaustão HEPA)', entulho_coberto: 'Entulho em recipiente coberto',
  antecamara: 'Antecâmara', troca_roupa_equipe: 'Troca de roupa / propé da equipe' };
const SIT_OBRA = { planejada: 'aguarda CCIH', liberada: 'liberada', em_andamento: 'em andamento', suspensa: 'SUSPENSA', concluida: 'concluída', cancelada: 'cancelada' };
const GRUPO = { baixo: 'baixo', medio: 'médio', alto: 'alto', altissimo: 'altíssimo' };
const APOIO = { escuta: 'Escuta', oracao: 'Oração', sacramento: 'Sacramento', apoio_familia: 'Apoio à família', encaminhamento_lider: 'Encaminhado ao líder religioso' };
const SIT_DOC = { vencido: 'vencido', a_vencer: 'a vencer', em_dia: 'em dia' };

let G = null;
let pacienteSel = null;
const erro = (e) => G.toast(e.message, true);
const papel = () => G.getMe()?.papel;
const admin = () => papel() === 'admin';
const opera = () => ['admin', 'recepcao'].includes(papel());

// ------------------------------------------------------------------ resumo e contador (ADR-490)
async function resumo() {
  const r = await G.api('GET', '/site-ops/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#tcResumo').innerHTML = chip(r.terceiros_dentro, 'terceiro(s) no hospital') + chip(r.documentos_vencidos, 'com ASO ou NR-32 vencido', 'alerta')
    + chip(r.documentos_a_vencer, 'documento(s) a vencer', 'aviso') + chip(r.contratos_a_vencer, 'contrato(s) a vencer', 'aviso')
    + chip(r.obras_em_andamento, 'obra(s) em andamento') + chip(r.obras_suspensas, 'suspensa(s)', 'alerta') + chip(r.obras_aguardando_ccih, 'aguardando CCIH', 'aviso')
    + chip(r.obras_sem_inspecao_hoje, 'sem inspeção hoje', 'aviso') + chip(r.capelania_abertos, 'pedido(s) da capelania') + chip(r.capelania_atrasados, 'atrasado(s)', 'alerta');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="terceiros"]'); if (!nav) return;
  nav.querySelector('.tc-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont tc-cont tom-alerta" data-n="${n > 99 ? '99+' : n}" title="Obras suspensas, capelania atrasada e terceiros com documento vencido"></span>`);
}

// ------------------------------------------------------------------ terceirizados (ADR-481 a ADR-483)
let EMPRESAS = [];
async function desenharTerceiros() {
  const { empresas, trabalhadores } = await G.api('GET', '/site-ops/contractors'); EMPRESAS = empresas;
  const sel = $('#tcTrabForm [name=empresa_id]'); const obraSel = $('#tcObraForm [name=empresa_id]');
  const opcoes = empresas.map((e) => `<option value="${e.id}">${esc(e.nome)}</option>`).join('');
  sel.innerHTML = opcoes || '<option value="">Cadastre a empresa primeiro</option>';
  obraSel.innerHTML = '<option value="">Equipe própria (sem empresa)</option>' + opcoes;
  $('#tcEmpresas').innerHTML = empresas.length ? `<ul class="sp-lista">${empresas.map((e) => `<li><b>${esc(e.nome)}</b> <small class="muted">${SERVICO[e.servico]} · CNPJ ${e.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')}</small>
      <span class="gd-sit ${e.contrato}">contrato até ${dataBR(e.contrato_ate)}</span>${admin() ? ` <button type="button" class="link small" data-contrato="${e.id}">renovar</button>` : ''}</li>`).join('')}</ul>`
    : '<p class="muted estado-vazio">Nenhuma empresa cadastrada.</p>';
  const q = ($('#tcBusca').value || '').trim().toLowerCase();
  const lista = trabalhadores.filter((t) => !q || `${t.nome} ${t.empresa} ${t.doc_final}`.toLowerCase().includes(q));
  $('#tcTrabalhadores').innerHTML = lista.length ? `<table><thead><tr><th>Trabalhador</th><th>Empresa</th><th>ASO</th><th>NR-32</th><th>Portaria</th></tr></thead><tbody>
    ${lista.map((t) => `<tr><td>${esc(t.nome)} <small class="muted">doc. …${esc(t.doc_final)} · ${esc(t.funcao)}</small></td><td>${esc(t.empresa)}${t.contrato_vencido ? '<br><small class="rt-falha">contrato vencido</small>' : ''}</td>
      <td>${dataBR(t.aso_ate)}</td><td>${dataBR(t.nr32_ate)} <span class="gd-sit ${t.documentos}">${SIT_DOC[t.documentos]}</span></td>
      <td>${t.dentro ? `<span class="sp-ok">dentro · ${esc(t.dentro.area)} desde ${quando(t.dentro.entrada)}</span>` : (t.liberado ? '<span class="muted">fora</span>' : '<span class="rt-falha">entrada bloqueada</span>')}
        ${opera() ? `<div class="eq-acoes">${t.dentro ? `<button type="button" class="sm" data-saida="${t.id}">Saída</button>` : `<button type="button" class="sm primary" data-entrada="${t.id}" data-nome="${esc(t.nome)}"${t.liberado ? '' : ' disabled'}>Entrada</button>`}
          <button type="button" class="sm" data-docs="${t.id}">Documentos</button><button type="button" class="sm" data-inativar-trab="${t.id}">Inativar</button></div>` : ''}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nenhum trabalhador terceirizado cadastrado.</p>';
}

// ------------------------------------------------------------------ obras e ICRA (ADR-484 a ADR-486)
async function previaIcra() {
  const f = $('#tcObraForm');
  try {
    const r = await G.api('GET', `/site-ops/works/icra?tipo=${f.tipo.value}&grupo_risco=${f.grupo_risco.value}`);
    $('#tcIcra').innerHTML = `<b class="tc-classe c${r.classe}">Classe ${r.classe}</b> ${r.exige_ccih ? '<span class="rt-falha">precisa da liberação da CCIH antes de começar</span>' : '<span class="sp-ok">liberada ao abrir</span>'}
      <br><small class="muted">Medidas: ${r.medidas.map((m) => MEDIDA[m]).join(' · ')}</small>`;
  } catch { $('#tcIcra').textContent = ''; }
}
async function desenharObras() {
  const { obras } = await G.api('GET', '/site-ops/works');
  $('#tcObras').innerHTML = obras.length ? obras.map((o) => `<div class="tc-obra ${o.situacao}"><header><b>${esc(o.codigo)}</b> ${esc(o.titulo)} <b class="tc-classe c${o.classe}">Classe ${o.classe}</b>
      <span class="gd-sit ${o.situacao === 'suspensa' ? 'vencido' : o.situacao === 'planejada' ? 'a_vencer' : 'em_dia'}">${SIT_OBRA[o.situacao]}</span></header>
      <p class="small">${esc(o.local)} · tipo ${o.tipo}, risco ${GRUPO[o.grupo_risco]} · ${esc(o.empresa ?? 'equipe própria')} · ${dataBR(o.inicio_previsto)} a ${dataBR(o.fim_previsto)}${o.atrasada ? ' <span class="rt-falha">prazo vencido</span>' : ''}</p>
      ${o.obs ? `<p class="small muted">${esc(o.obs)}</p>` : ''}
      ${o.ultima_inspecao ? `<p class="small">Última inspeção: ${quando(o.ultima_inspecao.em)} · ${o.ultima_inspecao.ok ? '<span class="sp-ok">em ordem</span>' : '<span class="rt-falha">com falha</span>'}${['em_andamento'].includes(o.situacao) && !o.inspecionada_hoje ? ' · <span class="rt-falha">sem inspeção hoje</span>' : ''}</p>` : ''}
      ${['em_andamento', 'suspensa'].includes(o.situacao) ? `<details class="tc-insp"><summary>Inspecionar</summary><form data-inspecao="${o.id}" class="eq-form">
          ${o.medidas.map((m) => `<label class="inline"><input type="checkbox" name="m" value="${m}"> ${MEDIDA[m] ?? m}</label>`).join('')}
          <input name="obs" placeholder="O que está fora do padrão (obrigatório se algo falhou)" maxlength="300"><button class="primary">Registrar inspeção</button></form></details>` : ''}
      <div class="eq-acoes">${admin() && o.situacao === 'planejada' ? `<button type="button" class="sm primary" data-liberar-obra="${o.id}">Liberar (CCIH)</button>` : ''}
        ${opera() && o.situacao === 'liberada' ? `<button type="button" class="sm primary" data-iniciar="${o.id}">Iniciar</button>` : ''}
        ${admin() && o.situacao === 'suspensa' ? `<button type="button" class="sm" data-retomar="${o.id}">Retomar</button>` : ''}
        ${opera() && ['em_andamento', 'suspensa'].includes(o.situacao) ? `<button type="button" class="sm" data-encerrar="${o.id}" data-acao="concluir">Concluir</button>` : ''}
        ${opera() && ['planejada', 'liberada'].includes(o.situacao) ? `<button type="button" class="sm" data-encerrar="${o.id}" data-acao="cancelar">Cancelar</button>` : ''}</div></div>`).join('')
    : '<p class="muted estado-vazio">Nenhuma obra registrada.</p>';
}

// ------------------------------------------------------------------ capelania (ADR-487 a ADR-489)
async function buscarPaciente(termo) {
  const box = $('#tcPacLista');
  if (termo.trim().length < 2) { box.innerHTML = ''; return; }
  const { pacientes } = await G.api('GET', `/patients?busca=${encodeURIComponent(termo.trim())}`);
  box.innerHTML = pacientes.slice(0, 6).map((p) => `<button type="button" class="sm" data-pac="${p.id}" data-nome="${esc(p.nome)}" data-pront="${esc(p.prontuario)}">${esc(p.nome)} · ${esc(p.prontuario)}</button>`).join('')
    || '<small class="muted">Nenhum paciente.</small>';
}
function escolherPaciente(p) {
  pacienteSel = p; $('#tcPacEscolhido').innerHTML = p ? `Paciente: <b>${esc(p.nome)}</b> · prontuário ${esc(p.prontuario)} <button type="button" class="link small" data-pac-limpar>trocar</button>` : '';
  $('#tcPacBusca').hidden = !!p; $('#tcPacLista').innerHTML = '';
}
async function desenharCapelania() {
  const { abertos, recentes, indicadores: i } = await G.api('GET', '/site-ops/chaplaincy');
  $('#tcCapInd').textContent = i.atendidos_30d ? `30 dias: ${i.atendidos_30d} atendido(s), ${i.pct_no_prazo}% no prazo, ${i.horas_medias} h em média` : 'Sem atendimentos nos últimos 30 dias.';
  $('#tcCapAbertos').innerHTML = abertos.length ? `<ul class="sp-lista">${abertos.map((a) => `<li class="${a.atrasado ? 'tc-atrasado' : ''}"><b>${esc(a.codigo)}</b> ${esc(a.paciente)}
      <small class="muted">${esc(a.local)}${a.credo ? ` · ${esc(a.credo)}` : ''} · pedido por ${a.pedido_por}</small>
      <span class="gd-sit ${a.atrasado ? 'vencido' : a.prioridade === 'urgente' ? 'a_vencer' : 'em_dia'}">${a.prioridade}${a.atrasado ? ' · ATRASADO' : ''} · até ${quando(a.prazo)}</span>
      <span class="eq-acoes"><button type="button" class="sm primary" data-atender="${a.id}">Atendido</button><button type="button" class="sm" data-fechar="${a.id}" data-acao="recusado">Recusou</button>
        <button type="button" class="sm" data-fechar="${a.id}" data-acao="cancelar">Cancelar</button></span></li>`).join('')}</ul>` : '<p class="muted estado-vazio">Nenhum pedido aberto.</p>';
  $('#tcCapRecentes').innerHTML = recentes.length ? `<ul class="sp-lista">${recentes.map((r) => `<li><span class="sp-quando">${quando(r.em)}</span> ${esc(r.codigo)} ${esc(r.paciente)}
      <small class="muted">${r.situacao}${r.apoio ? ` · ${r.apoio.map((x) => APOIO[x]).join(', ')}` : ''}${r.fora_do_prazo ? ' · fora do prazo' : ''}</small></li>`).join('')}</ul>` : '';
}

const atualizar = () => Promise.all([resumo(), desenharTerceiros(), desenharObras(), desenharCapelania()]).catch(erro);
const enviar = (sel, fn, manter = false) => $(sel).addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try { await fn(ev.target); if (!manter) { ev.target.reset(); ev.target.querySelectorAll('[data-padrao]').forEach((x) => { x.value = x.dataset.padrao; }); } await atualizar(); } catch (e) { erro(e); }
});
const opc = (v) => (String(v ?? '').trim() ? String(v).trim() : undefined);

/** Carrega a aba "Terceiros, obras e capelania" (data-tab="terceiros"). */
export async function carregarTerceiros() {
  if (!G) return;
  const sec = $('#tab-terceiros');
  sec.querySelectorAll('[data-so-opera]').forEach((x) => { x.hidden = !opera(); });
  sec.querySelectorAll('[data-so-admin]').forEach((x) => { x.hidden = !admin(); });
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    const hoje = new Date().toLocaleDateString('en-CA'); const em = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA');
    const pad = (s, v) => { $(s).dataset.padrao = $(s).value = v; };
    pad('#tcEmpForm [name=contrato_ate]', em(365)); pad('#tcTrabForm [name=aso_ate]', em(365)); pad('#tcTrabForm [name=nr32_ate]', em(365));
    pad('#tcObraForm [name=inicio_previsto]', hoje); pad('#tcObraForm [name=fim_previsto]', em(14));
    $('#tcBusca').addEventListener('input', () => desenharTerceiros().catch(erro));
    $('#tcObraForm').addEventListener('change', (ev) => { if (['tipo', 'grupo_risco'].includes(ev.target.name)) previaIcra(); });
    $('#tcObraForm').addEventListener('reset', () => setTimeout(previaIcra));
    previaIcra();
    let t;
    $('#tcPacBusca').addEventListener('input', (ev) => { clearTimeout(t); t = setTimeout(() => buscarPaciente(ev.target.value).catch(erro), 300); });
    enviar('#tcEmpForm', (f) => G.api('POST', '/site-ops/companies', { nome: f.nome.value, cnpj: f.cnpj.value, servico: f.servico.value, contrato_ate: f.contrato_ate.value }).then(() => G.toast('Empresa cadastrada.')));
    enviar('#tcTrabForm', (f) => G.api('POST', '/site-ops/workers', { empresa_id: f.empresa_id.value, nome: f.nome.value, doc_final: f.doc_final.value, funcao: f.funcao.value,
      aso_ate: f.aso_ate.value, nr32_ate: f.nr32_ate.value }).then(() => G.toast('Trabalhador cadastrado.')));
    enviar('#tcObraForm', (f) => G.api('POST', '/site-ops/works', { titulo: f.titulo.value, local: f.local.value, tipo: f.tipo.value, grupo_risco: f.grupo_risco.value,
      empresa_id: opc(f.empresa_id.value), inicio_previsto: f.inicio_previsto.value, fim_previsto: f.fim_previsto.value })
      .then((r) => G.toast(`Obra ${r.codigo}: classe ${r.classe}${r.exige_ccih ? ', aguardando a CCIH' : ', liberada'}.`)));
    enviar('#tcCapForm', async (f) => {
      if (!pacienteSel) throw new Error('Escolha o paciente');
      const r = await G.api('POST', '/site-ops/chaplaincy', { paciente_id: pacienteSel.id, local: f.local.value, credo: opc(f.credo.value), pedido_por: f.pedido_por.value,
        consentimento: f.consentimento.checked, prioridade: f.prioridade.value });
      G.toast(`Pedido ${r.codigo}: visita até ${quando(r.prazo)}.`); escolherPaciente(null); $('#tcPacBusca').value = '';
    });
    sec.addEventListener('submit', async (ev) => {
      const f = ev.target.closest('[data-inspecao]'); if (!f) return;
      ev.preventDefault(); ev.stopPropagation();
      const conferidas = Object.fromEntries([...f.querySelectorAll('[name=m]')].map((x) => [x.value, x.checked]));
      try {
        const r = await G.api('POST', `/site-ops/works/${f.dataset.inspecao}/inspections`, { conferidas, obs: opc(f.obs.value) });
        G.toast(r.ok ? 'Inspeção em ordem.' : `Inspeção com falha: obra ${r.situacao === 'suspensa' ? 'suspensa' : 'segue suspensa'}.`, !r.ok);
        await atualizar();
      } catch (e) { erro(e); }
    }, true);
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.type === 'submit' || b.closest('form')) return;
      const d = b.dataset;
      try {
        if (d.pac) { escolherPaciente({ id: d.pac, nome: d.nome, prontuario: d.pront }); return; }
        if (d.pacLimpar !== undefined) { escolherPaciente(null); $('#tcPacBusca').value = ''; $('#tcPacBusca').focus(); return; }
        if (d.contrato) { const ate = prompt('Contrato renovado até (AAAA-MM-DD):', new Date(Date.now() + 365 * 86400000).toLocaleDateString('en-CA')); if (!ate) return; await G.api('POST', `/site-ops/companies/${d.contrato}/contract`, { contrato_ate: ate.trim() }); }
        else if (d.entrada) { const area = prompt(`Entrada de ${d.nome}. Área de trabalho:`); if (!area) return; await G.api('POST', `/site-ops/workers/${d.entrada}/enter`, { area }); G.toast('Entrada registrada.'); }
        else if (d.saida) { await G.api('POST', `/site-ops/workers/${d.saida}/exit`, {}); }
        else if (d.docs) {
          const aso = prompt('Nova validade do ASO (AAAA-MM-DD, em branco mantém):', ''); if (aso === null) return;
          const nr = prompt('Nova validade do NR-32 (AAAA-MM-DD, em branco mantém):', ''); if (nr === null) return;
          await G.api('POST', `/site-ops/workers/${d.docs}/documents`, { aso_ate: opc(aso), nr32_ate: opc(nr) }); G.toast('Documentos atualizados.');
        } else if (d.inativarTrab) { const m = prompt('Motivo da inativação:'); if (!m) return; await G.api('POST', `/site-ops/workers/${d.inativarTrab}/deactivate`, { motivo: m }); }
        else if (d.liberarObra) { const o = prompt('Liberação da CCIH: condições ou observações (mín. 5 letras):'); if (!o) return; await G.api('POST', `/site-ops/works/${d.liberarObra}/approve`, { obs: o }); }
        else if (d.iniciar) { await G.api('POST', `/site-ops/works/${d.iniciar}/start`, {}); }
        else if (d.retomar) { const o = prompt('O que foi corrigido?'); if (!o) return; await G.api('POST', `/site-ops/works/${d.retomar}/resume`, { obs: o }); }
        else if (d.encerrar) { const o = prompt(d.acao === 'concluir' ? 'Conclusão (ex.: área limpa e liberada pela CCIH):' : 'Motivo do cancelamento:'); if (!o) return; await G.api('POST', `/site-ops/works/${d.encerrar}/close`, { acao: d.acao, obs: o }); }
        else if (d.atender) {
          const chaves = Object.keys(APOIO);
          const r = prompt(`Apoio prestado (números separados por vírgula):\n${chaves.map((k, i) => `${i + 1} ${APOIO[k]}`).join('\n')}`, '1'); if (!r) return;
          const apoio = r.split(',').map((x) => chaves[Number(x.trim()) - 1]).filter(Boolean); if (!apoio.length) return;
          const x = await G.api('POST', `/site-ops/chaplaincy/${d.atender}/close`, { acao: 'atender', apoio }); G.toast(x.fora_do_prazo ? 'Atendimento registrado (fora do prazo).' : 'Atendimento registrado.');
        } else if (d.fechar) { const o = prompt(d.acao === 'recusado' ? 'O paciente recusou na visita. Observação:' : 'Motivo do cancelamento (ex.: alta):'); if (!o) return; await G.api('POST', `/site-ops/chaplaincy/${d.fechar}/close`, { acao: d.acao, obs: o }); }
        else return;
        await atualizar();
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarTerceiros({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('terceiros') && api('GET', '/site-ops/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 900_000);
  const ir = (foco) => { document.querySelector('#tabs button[data-tab="terceiros"]')?.click(); if (foco) setTimeout(() => $(foco)?.focus(), 400); };
  return [
    { id: 'terceiro', titulo: 'Portaria: entrada de terceirizado', icone: 'pessoa', rodar: () => ir('#tcBusca') },
    { id: 'obra', titulo: 'Obras: nova obra com avaliação de risco (ICRA)', icone: 'escudo', rodar: () => ir('#tcObraForm [name=titulo]') },
    { id: 'capelania', titulo: 'Pedir visita da capelania', icone: 'coracao', rodar: () => ir('#tcPacBusca') },
  ];
}
