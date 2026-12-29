// Croft — regulação do SUS (ADR-713): solicitações do SISREG, prazos, baixa, devolução e as vagas do mês. Sem integração: digitação ou planilha.
import { lerArquivo } from './importar.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, L = null, V = null, R = null, planilha = null;
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—');
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const SIT = { a_agendar: ['A agendar', 'b-agendado'], cancelada_na_agenda: ['Agendamento cancelado', 'b-atrasado'], agendada: ['Agendada', 'b-ok'], compareceu: ['Compareceu, dar baixa', 'b-agendado'], faltou: ['Faltou, dar baixa', 'b-agendado'], concluida: ['Baixa dada', 'b-ok'], devolvida: ['Devolvida', ''] };
const ALERTA = { prazo_vencido: ['Prazo vencido', 'b-atrasado'], prazo_vencendo: ['Prazo em até 3 dias', 'b-atrasado'], depois_do_prazo: ['Marcada depois do prazo', 'b-atrasado'], baixa_atrasada: ['Baixa atrasada', 'b-atrasado'] };
const STATUS = { agendado: 'agendado', confirmado: 'confirmado', em_atendimento: 'em atendimento', realizado: 'realizado', faltou: 'faltou', cancelado: 'cancelado' };
const selo = ([t, c]) => `<span class="badge ${c}">${t}</span>`;
const edita = () => ['recepcao', 'admin'].includes(G.getMe()?.papel);
const procs = () => (G.catalogo()?.procedimentos ?? []).map((p) => [p.id, p.nome]);

export async function carregarRegulacao() {
  if (!$('#rgsMes').value) $('#rgsMes').value = G.hoje().slice(0, 7);
  $('#rgsAcoes').hidden = !edita();
  await Promise.all([lista(), vagas()]);
}
async function lista() {
  const b = $('#rgsBusca').value.trim(); L = await G.api('GET', `/regulation/requests?situacao=${$('#rgsSituacao').value}${b ? `&busca=${encodeURIComponent(b)}` : ''}`); const r = L.resumo;
  $('#rgsResumo').innerHTML = `<div><b>${r.a_agendar}</b><span>a agendar</span></div><div class="${r.prazo_vencido ? 'err' : ''}"><b>${r.prazo_vencido}</b><span>com prazo vencido</span></div><div><b>${r.vencendo}</b><span>vencem em até 3 dias</span></div><div><b>${r.agendadas}</b><span>agendadas</span></div><div><b>${r.dar_baixa}</b><span>a dar baixa</span></div>`;
  $('#rgsLista').innerHTML = L.itens.length ? G.table([['Solicitação', (x) => `<b>${esc(x.codigo)}</b>${x.risco ? `<div class="sub">risco ${esc(x.risco)}</div>` : ''}`], ['Paciente', (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.paciente.prontuario)}${x.paciente.telefone ? ` · ${esc(x.paciente.telefone)}` : ''}</div>`],
    ['Serviço', (x) => `${esc(x.procedimento.nome)}${x.unidade ? `<div class="sub">${esc(x.unidade)}</div>` : ''}`], ['Dia da central', (x) => `${br(x.data)}${x.hora ? ` ${x.hora}` : ''}<div class="sub">prazo ${br(x.prazo)}</div>`],
    ['Situação', (x) => `${selo(SIT[x.situacao])}${x.alerta ? `<div>${selo(ALERTA[x.alerta])}</div>` : ''}${x.agendamento && x.situacao === 'agendada' ? `<div class="sub">${quando(x.agendamento.inicio)}</div>` : ''}${x.encerramento ? `<div class="sub">${x.encerramento.resultado ? (x.encerramento.resultado === 'faltou' ? 'faltou' : 'compareceu') : esc(x.encerramento.motivo)}</div>` : ''}`],
    ['', (x) => `<button type="button" class="sm" data-rgs="${x.id}">Abrir</button>`]], L.itens) : `<p class="muted estado-vazio">${b ? 'Nada encontrado.' : 'Nenhuma solicitação nesta situação.'}</p>`;
  document.querySelectorAll('[data-rgs]').forEach((x) => { x.onclick = G.run(() => abrir(x.dataset.rgs)); });
}
const abrir = async (id) => mostrar(await G.api('GET', `/regulation/requests/${id}`), true);
const depois = async (r, aviso) => { G.toast(aviso); mostrar(r); await carregarRegulacao(); };
function mostrar(r, rolar) {
  R = r; const viva = !r.encerramento, resultado = r.situacao === 'compareceu' || r.situacao === 'faltou', solta = r.situacao === 'a_agendar' || r.situacao === 'cancelada_na_agenda';
  $('#rgsDetalhe').innerHTML = `<div class="card"><div class="rng-topo"><h3 tabindex="-1">${esc(r.codigo)} · ${esc(r.paciente.nome)}</h3>${selo(SIT[r.situacao])}${r.alerta ? ` ${selo(ALERTA[r.alerta])}` : ''}<button type="button" class="sm" id="rgsFechar">Fechar</button></div>
    <p class="small">${esc(r.procedimento.nome)} · dia marcado pela central: ${br(r.data)}${r.hora ? ` às ${r.hora}` : ''} · resolver até ${br(r.prazo)}${r.risco ? ` · ${esc(L.riscos[r.risco])}` : ''}${r.unidade ? ` · ${esc(r.unidade)}` : ''}${r.observacao ? `<br>${esc(r.observacao)}` : ''}</p>
    ${r.agendamento ? `<p>Agendamento ${esc(r.agendamento.protocolo)}: ${quando(r.agendamento.inicio)}, ${STATUS[r.agendamento.status] ?? esc(r.agendamento.status)}.</p>` : viva ? '<p>Ainda sem agendamento no Croft. Marque na Agenda e escolha aqui.</p>' : ''}
    ${r.encerramento ? `<p>${r.encerramento.resultado ? `Baixa: ${r.encerramento.resultado === 'faltou' ? 'faltou' : 'compareceu'}` : `Devolvida: ${esc(r.encerramento.motivo)}`} em ${quando(r.encerramento.em)} por ${esc(r.encerramento.por)}${r.encerramento.nota ? `. ${esc(r.encerramento.nota)}` : ''}</p>` : ''}
    ${viva && edita() && !resultado ? `<label class="rgs-ag">${r.agendamento ? 'Trocar o agendamento' : 'Agendamento desta vaga'} <select id="rgsAg"><option value="">Nenhum</option>${r.candidatos.map((a) => `<option value="${a.id}"${a.id === r.agendamento?.id ? ' selected' : ''}>${quando(a.inicio)} · ${esc(a.procedimento ?? '')} · ${STATUS[a.status]}${a.mesmo ? '' : ' (outro serviço)'}</option>`).join('')}</select></label>${r.candidatos.length ? '' : '<p class="sub">O paciente não tem agendamento perto deste dia.</p>'}` : ''}
    <div class="toolbar">${viva && edita() && !resultado ? '<button type="button" id="rgsLigar">Gravar o agendamento</button>' : ''}${viva && (resultado || (r.situacao === 'a_agendar' && r.data <= G.hoje())) ? `<button type="button"${resultado ? ' class="primary"' : ''} id="rgsBaixa">Dar baixa</button>` : ''}${viva && edita() && (solta || r.situacao === 'faltou') ? '<button type="button" id="rgsDevolver">Devolver a vaga</button>' : ''}
      ${viva && edita() ? '<button type="button" id="rgsEditar">Alterar dados</button>' : ''}${!viva && G.getMe()?.papel === 'admin' ? '<button type="button" id="rgsReabrir">Reabrir</button>' : ''}</div></div>`;
  $('#rgsFechar').onclick = () => { $('#rgsDetalhe').innerHTML = ''; R = null; };
  const liga = (id, f) => { if ($(id)) $(id).onclick = G.run(f); }, url = `/regulation/requests/${r.id}`;
  liga('#rgsLigar', async () => depois(await G.api('PUT', `${url}/appointment`, { agendamento_id: $('#rgsAg').value || null }), 'Agendamento gravado'));
  liga('#rgsBaixa', async () => {
    const f = await G.ask('Dar baixa', '<p class="small">O Croft não fala com o SISREG: confirme lá a execução ou a falta e registre aqui.</p>', [resultado ? { name: 'resultado', label: 'O que consta na agenda', options: [[r.situacao, r.situacao === 'faltou' ? 'Faltou' : 'Compareceu']] } : { name: 'resultado', label: 'Resultado', options: [['compareceu', 'Compareceu'], ['faltou', 'Faltou']] }, { name: 'nota', label: 'Observação (opcional)' }]);
    if (f) await depois(await G.api('POST', `${url}/complete`, { resultado: f.resultado, nota: f.nota || undefined }), 'Baixa registrada');
  });
  liga('#rgsDevolver', async () => {
    const f = await G.ask('Devolver a vaga à central', '<p class="small">Devolva também no SISREG, para a central chamar outra pessoa.</p>', [{ name: 'motivo', label: 'Motivo', options: Object.entries(L.motivos) }, { name: 'nota', label: 'Detalhe (obrigatório se for outro motivo)' }]);
    if (f) await depois(await G.api('POST', `${url}/return`, { motivo: f.motivo, nota: f.nota || undefined }), 'Vaga devolvida');
  });
  liga('#rgsEditar', async () => {
    const f = await G.ask(`Alterar ${r.codigo}`, '', campos(r)); if (f) await depois(await G.api('PATCH', url, corpo(f)), 'Dados gravados');
  });
  liga('#rgsReabrir', async () => { const f = await G.ask('Reabrir a solicitação', '', [{ name: 'motivo', label: 'Motivo', required: true }]); if (f) await depois(await G.api('POST', `${url}/reopen`, f), 'Solicitação reaberta'); });
  if (rolar) { $('#rgsDetalhe h3').focus({ preventScroll: true }); $('#rgsDetalhe').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
const campos = (r) => [{ name: 'procedimento_id', label: 'Serviço', options: procs(), value: r?.procedimento.id }, { name: 'data', label: 'Dia marcado pela central', type: 'date', required: true, value: r?.data ?? '' }, { name: 'hora', label: 'Hora (opcional)', type: 'time', value: r?.hora ?? '' },
  { name: 'prazo', label: 'Resolver até', type: 'date', value: r?.prazo ?? '' }, { name: 'risco', label: 'Classificação de risco', options: [['', 'Não informada'], ...Object.entries(L.riscos)], value: r?.risco ?? '' }, { name: 'unidade', label: 'Unidade solicitante (opcional)', value: r?.unidade ?? '' }, { name: 'observacao', label: 'Observação (opcional)', value: r?.observacao ?? '' }];
const corpo = (f) => ({ procedimento_id: f.procedimento_id, data: f.data, hora: f.hora ? f.hora.slice(0, 5) : null, prazo: f.prazo || undefined, risco: f.risco || null, unidade: f.unidade || null, observacao: f.observacao || null });
async function nova() {
  const f = await G.ask('Nova solicitação regulada', '<p class="small">Copie do SISREG. O paciente precisa estar cadastrado. Sem prazo, vale o dia marcado pela central.</p>', [{ name: 'codigo', label: 'Código da solicitação', required: true }, { name: 'prontuario', label: 'Prontuário', required: true }, ...campos(null)]);
  if (!f) return; const r = await G.api('POST', '/regulation/requests', { codigo: f.codigo, prontuario: f.prontuario, ...corpo(f) }); G.toast(`Solicitação ${r.codigo} registrada`); await carregarRegulacao(); mostrar(r, true);
}

// ------------------------------------------------------------------ planilha
const PL = { pronta: ['Pronta', 'b-ok'], gravada: ['Importada', 'b-ok'], ja_existe: ['Já registrada', ''], erro: ['Com erro', 'b-atrasado'] };
async function conferir(arq) {
  const linhas = (await lerArquivo(arq)).filter((l) => l.some((c) => String(c ?? '').trim())).map((l) => l.slice(0, 60).map((c) => String(c ?? '').slice(0, 500)));
  if (linhas.length < 2) throw new Error('A planilha está vazia: a primeira linha tem os títulos das colunas e as outras, as solicitações.');
  if (linhas.length > 501) throw new Error('São no máximo 500 solicitações por planilha: divida o arquivo.');
  planilha = linhas; resultado(await G.api('POST', '/regulation/import', { conferir: true, linhas }), arq.name, false);
}
function resultado(r, nome, gravou) {
  $('#rgsPlanilha').innerHTML = `<div class="card"><h3 tabindex="-1">${esc(nome)}</h3><p>${gravou ? `<b>${r.gravadas}</b> importada(s)` : `<b>${r.prontas}</b> pronta(s) para importar`}${r.ja_existem ? `, ${r.ja_existem} já registrada(s)` : ''}${r.com_erro ? `, <b>${r.com_erro}</b> com erro (não entram)` : ''}.</p>
    <div class="toolbar">${!gravou && r.prontas ? `<button type="button" class="primary" id="rgsImportar">Importar ${r.prontas} solicitação(ões)</button>` : ''}<button type="button" id="rgsPlFechar">${gravou ? 'Fechar' : 'Descartar'}</button></div>
    ${G.table([['Linha', (l) => l.linha], ['Solicitação', (l) => esc(l.codigo)], ['Paciente', (l) => esc(l.paciente)], ['Situação', (l) => `${selo(PL[l.situacao])}${l.erros.map((e) => `<div class="sub">${esc(e)}</div>`).join('')}`]], [...r.linhas].sort((a, b) => (b.situacao === 'erro') - (a.situacao === 'erro') || a.linha - b.linha))}</div>`;
  $('#rgsPlFechar').onclick = () => { $('#rgsPlanilha').innerHTML = ''; planilha = null; };
  if ($('#rgsImportar')) $('#rgsImportar').onclick = G.run(async () => { $('#rgsImportar').disabled = true; try { resultado(await G.api('POST', '/regulation/import', { conferir: false, linhas: planilha }), nome, true); await carregarRegulacao(); } finally { if ($('#rgsImportar')) $('#rgsImportar').disabled = false; } });
  $('#rgsPlanilha h3').focus({ preventScroll: true }); $('#rgsPlanilha').scrollIntoView({ block: 'start', behavior: 'smooth' });
}
function modelo() {
  const csv = `\ufeff${['Código da solicitação', 'CNS', 'CPF', 'Procedimento', 'Data', 'Hora', 'Prazo', 'Risco', 'Unidade solicitante', 'Observação'].join(';')}\r\n`, a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'modelo-regulacao.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ------------------------------------------------------------------ vagas do mês
async function vagas(d) {
  V = d ?? await G.api('GET', `/regulation/offers?mes=${$('#rgsMes').value}`);
  $('#rgsVagas').innerHTML = V.servicos.length ? G.table([['Serviço', (s) => esc(s.procedimento.nome)], ['Oferecidas', (s) => s.oferecidas ?? 'não informado'], ['Ocupadas', (s) => s.ocupadas], ['Livres', (s) => (s.livres == null ? '—' : s.livres < 0 ? `<b>${-s.livres} além da oferta</b>` : s.livres)],
    ['Devolvidas', (s) => s.devolvidas], ['Compareceram', (s) => s.compareceu], ['Faltaram', (s) => `${s.faltou}${s.falta_pct == null ? '' : `<div class="sub">${s.falta_pct}%</div>`}`],
    ['', (s) => (edita() ? `<div class="actions"><button type="button" class="sm" data-rgs-of="${s.procedimento.id}">${s.oferecidas == null ? 'Informar vagas' : 'Alterar'}</button>${s.livres > 0 ? `<button type="button" class="sm" data-rgs-dv="${s.oferta_id}">Devolver vagas</button>` : ''}</div>` : '')]], V.servicos) : '<p class="muted estado-vazio">Nenhuma vaga nem solicitação neste mês.</p>';
  if (V.devolucoes.length) $('#rgsVagas').insertAdjacentHTML('beforeend', `<details><summary>Vagas devolvidas sem paciente (${V.devolucoes.length})</summary><ul class="rng-and">${V.devolucoes.map((x) => `<li><b>${x.quantidade}</b> de ${esc(x.procedimento)}: ${esc(x.motivo)}<div class="sub">${quando(x.em)} · ${esc(x.por)}</div></li>`).join('')}</ul></details>`);
  document.querySelectorAll('[data-rgs-of]').forEach((b) => { b.onclick = G.run(() => oferta(V.servicos.find((s) => s.procedimento.id === b.dataset.rgsOf))); });
  document.querySelectorAll('[data-rgs-dv]').forEach((b) => { b.onclick = G.run(async () => { const s = V.servicos.find((x) => x.oferta_id === b.dataset.rgsDv);
    const f = await G.ask(`Devolver vagas de ${s.procedimento.nome}`, `<p class="small">${s.livres} vaga(s) livre(s) neste mês. Devolva também na central.</p>`, [{ name: 'quantidade', label: 'Quantas', type: 'number', required: true }, { name: 'motivo', label: 'Motivo', required: true }]);
    if (!f) return; await vagas(await G.api('POST', `/regulation/offers/${s.oferta_id}/return`, { quantidade: Number(f.quantidade), motivo: f.motivo })); G.toast('Vagas devolvidas'); }); });
}
async function oferta(s) {
  const f = await G.ask(s ? `Vagas de ${s.procedimento.nome}` : 'Vagas oferecidas à central', `<p class="small">Mês ${$('#rgsMes').value.split('-').reverse().join('/')}.</p>`, [...(s ? [] : [{ name: 'procedimento_id', label: 'Serviço', options: procs() }]), { name: 'quantidade', label: 'Vagas no mês', type: 'number', required: true, value: s?.oferecidas ?? '' }]);
  if (!f) return; await vagas(await G.api('PUT', '/regulation/offers', { mes: $('#rgsMes').value, procedimento_id: s?.procedimento.id ?? f.procedimento_id, quantidade: Number(f.quantidade) })); G.toast('Vagas gravadas');
}
export function iniciarRegulacao(g) {
  G = g; $('#rgsFiltros').onsubmit = (ev) => { ev.preventDefault(); G.run(lista)(); }; $('#rgsSituacao').onchange = G.run(lista); $('#rgsMes').onchange = G.run(() => vagas()); $('#rgsNova').onclick = G.run(nova); $('#rgsOferta').onclick = G.run(() => oferta(null)); $('#rgsModelo').onclick = modelo;
  $('#rgsArquivo').onchange = G.run(async () => { const a = $('#rgsArquivo').files[0]; if (!a) return; try { await conferir(a); } finally { $('#rgsArquivo').value = ''; } });
}
