// Croft — quem acessou o prontuário (ADR-692): avisos, consulta, regras e o pedido de justificativa ao abrir.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const MOTIVOS = [['atendimento', 'Vou atender ou apoiar o atendimento'], ['administrativo', 'Agendamento ou recepção'], ['faturamento', 'Faturamento ou auditoria de conta'],
  ['auditoria', 'Auditoria, qualidade ou comissão'], ['pedido_paciente', 'Pedido do paciente'], ['outro', 'Outro']];
const PAPEL = { recepcao: 'Recepção', farmacia: 'Farmácia', faturamento: 'Faturamento', admin: 'Administrador', suporte: 'Suporte' };
let G = null;

// ------------------------------------------------------------------ justificativa ao abrir (chamada pelo api() de app.js)
const pedidos = new Map();   // o prontuário faz três leituras juntas: um diálogo só
export function pedirJustificativa(prontuario) {
  if (!pedidos.has(prontuario) && $('#modal').open) return false;   // outro diálogo em uso: não o substitui
  if (!pedidos.has(prontuario)) pedidos.set(prontuario, (async () => {
    const f = await G.ask('Por que você precisa abrir este prontuário?', `<p>O paciente <b>${esc(prontuario)}</b> não tem atendimento recente com você ou com o hospital.</p>
      <p class="muted small">O motivo fica registrado com o seu nome, e o administrador pode conferir. Vale por 12 horas para este paciente.</p>`, [
      { name: 'motivo', label: 'Motivo', options: MOTIVOS }, { name: 'descricao', label: 'Explique em uma frase', required: true }]);
    if (!f) return false;
    await G.api('POST', '/record-accesses/justify', { prontuario, ...f });
    return true;
  })().finally(() => setTimeout(() => pedidos.delete(prontuario), 0)));
  return pedidos.get(prontuario);
}

// ------------------------------------------------------------------ avisos
const AVISO = {
  volume: (a) => `Abriu ${a.quantidade} prontuários no mesmo dia`,
  justificativas: (a) => `Justificou o acesso a ${a.quantidade} pacientes no mesmo dia`,
  madrugada: (a) => `Abriu ${a.quantidade} prontuário(s) sem vínculo entre 22h e 6h`,
  proprio: () => 'Abriu um prontuário com o próprio nome',
  colega: () => 'Abriu, sem vínculo, o prontuário com o nome de um colega',
};
let regras = null, avisos = [], todos = false;
function desenharAvisos() {
  const abertos = avisos.filter((a) => !a.revisao), l = todos ? avisos : abertos;
  $('#axAvisos').innerHTML = `<div class="toolbar"><h3>Avisos dos últimos 30 dias: ${abertos.length} a conferir</h3>
    ${avisos.length > abertos.length ? `<button type="button" id="axTodos">${todos ? 'Só os que faltam conferir' : `Ver também os ${avisos.length - abertos.length} conferidos`}</button>` : ''}</div>`
    + (l.length ? G.table([['Aviso', (a) => `<b>${esc((AVISO[a.tipo] ?? (() => a.tipo))(a))}</b>${a.paciente ? `<div class="sub">${esc(a.paciente.nome)} · ${esc(a.paciente.prontuario)}</div>` : ''}`],
      ['Quem', (a) => esc(a.pessoa)], ['Dia', (a) => dataBR(a.dia)],
      ['Conferência', (a) => (a.revisao ? `<b>${a.revisao.conclusao === 'esperado' ? 'Acesso esperado' : 'A apurar'}</b><div class="sub">${esc(a.revisao.observacao)} · ${esc(a.revisao.por)}</div>` : '<span class="muted">falta conferir</span>')],
      ['', (a) => `<div class="actions"><button type="button" class="sm" data-ax-ver="${esc(a.chave)}">Ver acessos</button><button type="button" class="sm" data-ax-conf="${esc(a.chave)}">${a.revisao ? 'Rever' : 'Conferir'}</button></div>`]], l)
      : '<p class="muted estado-vazio">Nenhum acesso fora do padrão a conferir.</p>');
  if ($('#axTodos')) $('#axTodos').onclick = () => { todos = !todos; desenharAvisos(); };
  const achar = (k) => avisos.find((a) => a.chave === k);
  document.querySelectorAll('[data-ax-ver]').forEach((b) => b.onclick = G.run(async () => {
    const a = achar(b.dataset.axVer);
    $('#axDe').value = $('#axAte').value = a.dia; $('#axPessoa').value = a.pessoa; $('#axPac').value = a.paciente?.prontuario ?? ''; $('#axVinc').value = '';
    await listar(); $('#axLista').scrollIntoView({ block: 'start' });
  }));
  document.querySelectorAll('[data-ax-conf]').forEach((b) => b.onclick = G.run(async () => {
    const a = achar(b.dataset.axConf);
    const f = await G.ask('Conferir aviso', `<p><b>${esc(AVISO[a.tipo](a))}</b><br>${esc(a.pessoa)} · ${dataBR(a.dia)}</p><p class="muted small">O aviso é um indício, não prova de irregularidade.</p>`, [
      { name: 'conclusao', label: 'Conclusão', options: [['esperado', 'Acesso esperado'], ['apurar', 'Precisa ser apurado']], value: a.revisao?.conclusao },
      { name: 'observacao', label: 'Observação', required: true, value: a.revisao?.observacao ?? '' }]);
    if (!f) return;
    avisos = (await G.api('POST', '/record-accesses/alerts/review', { chave: a.chave, ...f })).alertas;
    G.toast('Aviso conferido'); desenharAvisos();
  }));
}

// ------------------------------------------------------------------ consulta
async function listar() {
  const q = new URLSearchParams();
  for (const [k, el] of [['de', '#axDe'], ['ate', '#axAte'], ['prontuario', '#axPac'], ['pessoa', '#axPessoa'], ['vinculo', '#axVinc']]) if ($(el).value.trim()) q.set(k, $(el).value.trim());
  const r = await G.api('GET', `/record-accesses?${q}`);
  const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), dateStyle: 'short', timeStyle: 'short' });
  $('#axLista').innerHTML = `<p class="small">${r.total} acesso(s)${r.fora_do_vinculo ? `, ${r.fora_do_vinculo} sem vínculo com o paciente` : ''}${r.total > r.limite ? `. Aparecem os ${r.limite} mais recentes: reduza o período para ver os outros` : ''}</p>`
    + (r.acessos.length ? G.table([['Quando', (a) => quando(a.em)], ['Quem', (a) => `<b>${esc(a.pessoa)}</b><div class="sub">${esc(PAPEL[a.papel] ?? a.papel)}${a.chave_api ? ' · chave de API' : ''}</div>`],
      ['Paciente', (a) => `${esc(a.paciente.nome)}<div class="sub">${esc(a.paciente.prontuario)}</div>`], ['O que abriu', (a) => `${esc(a.tela)}${a.detalhe ? `<div class="sub">${esc(a.detalhe)}</div>` : ''}${a.unidade ? `<div class="sub">na unidade ${esc(a.unidade)}</div>` : ''}`],
      ['Vínculo', (a) => `<span class="fp-alerta-chip ${a.vinculo === 'sem_vinculo' ? 'tom-alerta' : a.vinculo === 'justificado' ? 'tom-atencao' : 'tom-ok'}">${esc(a.vinculo_nome)}</span>${
        a.justificativa ? `<div class="sub">${esc(a.justificativa.motivo)}: ${esc(a.justificativa.descricao)}</div>` : ''}`]], r.acessos)
      : '<p class="muted estado-vazio">Nenhum acesso com esses filtros.</p>');
}
export async function carregarAcessos() {
  if (!$('#axDe').value && !$('#axAte').value) { $('#axAte').value = G.hoje(); $('#axDe').value = G.somaDias(G.hoje(), -6); }
  const [r] = await Promise.all([G.api('GET', '/record-accesses/alerts'), listar()]);
  avisos = r.alertas; regras = r.regras; desenharAvisos();
}

export function iniciarAcessos(g) {
  G = g;
  $('#axForm').onsubmit = (ev) => { ev.preventDefault(); G.run(listar)(); };
  $('#axRegras').onclick = G.run(async () => {
    const f = await G.ask('Regras de acesso ao prontuário', '<p class="muted small">O registro de quem abriu acontece sempre. Aqui você define quando pedir o motivo e quando avisar.</p>', [
      { name: 'exigir', label: 'Paciente sem vínculo', options: [['sim', 'Pedir o motivo antes de abrir'], ['nao', 'Só registrar, sem perguntar']], value: regras.exigir_justificativa ? 'sim' : 'nao' },
      { name: 'dias', label: 'O vínculo vale por quantos dias depois do último atendimento', type: 'number', value: regras.dias_vinculo, required: true },
      { name: 'limite', label: 'Avisar quando uma pessoa abrir mais de quantos prontuários no dia', type: 'number', value: regras.limite_dia, required: true },
      { name: 'just', label: 'Avisar a partir de quantas justificativas no dia', type: 'number', value: regras.limite_justificativas, required: true }]);
    if (!f) return;
    await G.api('PUT', '/record-accesses/settings', { exigir_justificativa: f.exigir === 'sim', dias_vinculo: Number(f.dias), limite_dia: Number(f.limite), limite_justificativas: Number(f.just) });
    G.toast('Regras salvas'); await carregarAcessos();
  });
}
