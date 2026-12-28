// Croft — médicos encaminhadores e carta de retorno (ADR-694).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const CONSELHOS = ['CRM', 'CRO', 'COREN', 'CRP', 'CREFITO', 'CRN', 'CRF', 'outro'].map((x) => [x, x === 'outro' ? 'Outro' : x]);
const ENVIOS = [['entregue_ao_paciente', 'Entregue ao paciente'], ['e_mail', 'E-mail'], ['correio', 'Correio'], ['whatsapp', 'WhatsApp'], ['outro', 'Outro']];
let G = null, medicos = [], filtro = { pendentes: 'true' }, titulo = '';
const pode = () => ['recepcao', 'admin'].includes(G.getMe()?.papel);

const camposMedico = (m = {}) => [
  { name: 'nome', label: 'Nome completo', required: true, value: m.nome }, { name: 'conselho', label: 'Conselho', options: CONSELHOS, value: m.conselho ?? 'CRM' },
  { name: 'numero', label: 'Número no conselho', required: true, value: m.numero }, { name: 'uf', label: 'UF do conselho', required: true, value: m.uf },
  { name: 'especialidade', label: 'Especialidade', value: m.especialidade }, { name: 'clinica', label: 'Clínica ou hospital', value: m.clinica }, { name: 'cidade', label: 'Cidade', value: m.cidade },
  { name: 'telefone', label: 'Telefone', type: 'tel', value: m.telefone }, { name: 'email', label: 'E-mail', type: 'email', value: m.email }, { name: 'observacoes', label: 'Observações', value: m.observacoes }];

async function relatorio() {
  const q = new URLSearchParams();
  for (const [k, el] of [['de', '#mzDe'], ['ate', '#mzAte'], ['busca', '#mzBusca']]) if ($(el).value.trim()) q.set(k, $(el).value.trim());
  if ($('#mzInat').checked) q.set('inativos', 'true');
  const r = await G.api('GET', `/referring-physicians?${q}`);
  medicos = r.medicos;
  $('#mzResumo').innerHTML = `<div><b>${r.totais.encaminhamentos}</b><span>encaminhamento(s) no período</span></div><div><b>${r.totais.cartas}</b><span>com carta de retorno</span></div><div><b>${r.totais.sem_carta}</b><span>atendido(s) sem carta</span></div>`;
  $('#mzLista').innerHTML = medicos.length ? G.table([
    ['Encaminhador', (m) => `<b>${esc(m.nome)}</b>${m.ativo ? '' : ' <span class="muted small">inativo</span>'}<div class="sub">${esc([m.registro, m.especialidade].filter(Boolean).join(' · '))}</div>${m.clinica || m.cidade ? `<div class="sub">${esc([m.clinica, m.cidade].filter(Boolean).join(' · '))}</div>` : ''}`],
    ['Pacientes', (m) => m.pacientes], ['Atendidos', (m) => m.atendidos], ['Cartas', (m) => `${m.cartas}${m.sem_carta ? `<div class="sub">${m.sem_carta} sem carta</div>` : ''}`],
    ['Último', (m) => dataBR(m.ultimo) || '<span class="muted">—</span>'],
    ['', (m) => `<div class="actions"><button type="button" class="sm" data-mz-pac="${m.id}">Pacientes</button>${pode() ? `<button type="button" class="sm" data-mz-ed="${m.id}">Editar</button>` : ''}</div>`]], medicos)
    : '<p class="muted estado-vazio">Nenhum encaminhador cadastrado. Comece em Novo encaminhador.</p>';
  document.querySelectorAll('[data-mz-pac]').forEach((b) => b.onclick = G.run(async () => {
    const m = medicos.find((x) => x.id === b.dataset.mzPac); filtro = { medico_id: m.id, ...($('#mzDe').value ? { de: $('#mzDe').value } : {}), ...($('#mzAte').value ? { ate: $('#mzAte').value } : {}) }; titulo = `Pacientes de ${m.nome}`;
    await encaminhados(); $('#mzEnc').scrollIntoView({ block: 'start' });
  }));
  document.querySelectorAll('[data-mz-ed]').forEach((b) => b.onclick = G.run(async () => {
    const m = medicos.find((x) => x.id === b.dataset.mzEd);
    const f = await G.ask('Editar encaminhador', '', [...camposMedico(m), { name: 'ativo', label: 'Situação', options: [['sim', 'Ativo'], ['nao', 'Inativo']], value: m.ativo ? 'sim' : 'nao' }]);
    if (!f) return;
    await G.api('PATCH', `/referring-physicians/${m.id}`, { ...f, ativo: f.ativo === 'sim' }); G.toast('Encaminhador atualizado'); await carregarEncaminhadores();
  }));
}
async function imprimir(id) {
  const r = await fetch(`/api/v1/referral-letters/${id}/print`, { headers: { authorization: `Bearer ${G.chave()}` } });
  if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.erro?.mensagem ?? `HTTP ${r.status}`);
  const href = URL.createObjectURL(new Blob([await r.text()], { type: 'text/html' }));
  if (!window.open(href, '_blank')) Object.assign(document.createElement('a'), { href, download: 'carta-de-retorno.html' }).click();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}
async function encaminhados() {
  const { encaminhamentos: l } = await G.api('GET', `/patient-referrals?${new URLSearchParams(filtro)}`);
  const nome = titulo || 'Atendidos sem carta de retorno', valida = (e) => e.cartas.find((c) => !c.cancelada);
  $('#mzEnc').innerHTML = `<div class="toolbar"><h3>${esc(nome)}</h3>${filtro.pendentes ? '' : '<button type="button" id="mzPend">Ver só os atendidos sem carta</button>'}</div>` + (l.length ? G.table([
    ['Paciente', (e) => `<b>${esc(e.paciente.nome)}</b><div class="sub">${esc(e.paciente.prontuario)}</div>`],
    ['Encaminhado por', (e) => `${esc(e.medico.nome)}<div class="sub">${esc(e.medico.registro)}</div>`], ['Em', (e) => `${dataBR(e.data)}${e.motivo ? `<div class="sub">${esc(e.motivo)}</div>` : ''}`],
    ['Carta de retorno', (e) => { const c = valida(e); return c ? `<b>${esc(c.codigo)}</b><div class="sub">${c.envio ? esc(ENVIOS.find((x) => x[0] === c.envio)?.[1] ?? c.envio) + ` em ${new Date(c.enviada_em).toLocaleDateString('pt-BR', { timeZone: G.tz() })}` : 'envio não registrado'}</div>`
      : e.atendimentos.length ? '<span class="fp-alerta-chip tom-atencao">falta emitir</span>' : '<span class="muted">sem atendimento médico nos últimos 90 dias</span>'; }],
    ['', (e) => { const c = valida(e); return `<div class="actions">${c ? `<button type="button" class="sm" data-mz-pr="${c.id}">Imprimir</button>` : ''}${!pode() ? '' : c
      ? `${c.envio ? '' : `<button type="button" class="sm" data-mz-env="${c.id}">Registrar envio</button>`}<button type="button" class="sm" data-mz-cc="${c.id}">Cancelar carta</button>`
      : `${e.atendimentos.length ? `<button type="button" class="sm primary" data-mz-carta="${e.id}">Emitir carta</button>` : ''}<button type="button" class="sm" data-mz-ce="${e.id}">Cancelar registro</button>`}</div>`; }]], l)
    : `<p class="muted estado-vazio">${filtro.pendentes ? 'Nenhum paciente atendido sem carta de retorno.' : 'Nenhum paciente encaminhado no período.'}</p>`);
  if ($('#mzPend')) $('#mzPend').onclick = G.run(async () => { filtro = { pendentes: 'true' }; titulo = ''; await encaminhados(); });
  const acao = (a, fn) => document.querySelectorAll(`#mzEnc [${a}]`).forEach((b) => b.onclick = G.run(() => fn(b.getAttribute(a))));
  acao('data-mz-pr', imprimir);
  acao('data-mz-env', async (id) => { const f = await G.ask('Registrar envio da carta', '<p class="muted small">O sistema não envia a carta: ela tem dado clínico e vai assinada. Registre como ela saiu.</p>', [{ name: 'forma', label: 'Como foi enviada', options: ENVIOS }]);
    if (f) { await G.api('POST', `/referral-letters/${id}/sent`, f); G.toast('Envio registrado'); await encaminhados(); } });
  const cancelar = (url, t, p) => async (id) => { const f = await G.ask(t, `<p class="small">${p}</p>`, [{ name: 'motivo', label: 'Motivo', required: true }]);
    if (f) { await G.api('POST', url(id), f); G.toast('Cancelado'); await carregarEncaminhadores(); } };
  acao('data-mz-cc', cancelar((id) => `/referral-letters/${id}/cancel`, 'Cancelar carta de retorno', 'A conferência pública passa a mostrar "cancelada". Depois, dá para emitir outra.'));
  acao('data-mz-ce', cancelar((id) => `/patient-referrals/${id}/cancel`, 'Cancelar registro do encaminhamento', 'Use quando o paciente foi ligado ao médico errado.'));
  acao('data-mz-carta', async (id) => {
    const e = l.find((x) => x.id === id);
    const f = await G.ask(`Carta de retorno · ${e.paciente.prontuario}`, `<p>Paciente: <b>${esc(e.paciente.nome)}</b><br>Para: <b>${esc(e.medico.nome)}</b> (${esc(e.medico.registro)})</p>
      <p class="muted small">Sai em nome do médico do atendimento, que assina à mão. O texto não muda depois de emitido.</p>`, [
      { name: 'protocolo', label: 'Atendimento', options: e.atendimentos.map((a) => [a.protocolo, `${dataBR(a.data)} · ${a.medico} · ${a.protocolo}`]) },
      { name: 'avaliacao', label: 'Avaliação', type: 'textarea', rows: 4, required: true }, { name: 'conduta', label: 'Conduta', type: 'textarea', rows: 3, required: true },
      { name: 'seguimento', label: 'Seguimento (opcional)', type: 'textarea', rows: 2 }, { name: 'cid', label: 'CID-10 (opcional)' },
      { name: 'cid_autorizado', label: 'O paciente autorizou o CID na carta?', options: [['nao', 'Não'], ['sim', 'Sim, autorizou expressamente']] }]);
    if (!f) return;
    const c = await G.api('POST', `/patient-referrals/${id}/letters`, { ...f, cid_autorizado: f.cid_autorizado === 'sim' });
    G.toast(`Carta ${c.codigo} emitida`); await imprimir(c.id); await carregarEncaminhadores();
  });
}
export async function carregarEncaminhadores() {
  document.querySelectorAll('#tab-encaminhadores .mz-equipe').forEach((b) => { b.hidden = !pode(); });
  await Promise.all([relatorio(), encaminhados()]);
}
/** Também chamado da ficha do paciente (com o prontuário já escolhido). Devolve se registrou. */
export async function registrarEncaminhado(prontuario = '') {
  const { medicos: ms } = await G.api('GET', '/referring-physicians');
  if (!ms.length) { G.toast('Cadastre primeiro o encaminhador (Médicos encaminhadores → Novo encaminhador)', true); return false; }
  const f = await G.ask('Registrar paciente encaminhado', '', [{ name: 'prontuario', label: 'Prontuário', required: true, value: prontuario },
    { name: 'medico_id', label: 'Quem encaminhou', options: [...ms].sort((a, b) => a.nome.localeCompare(b.nome)).map((m) => [m.id, `${m.nome} · ${m.registro}`]) },
    { name: 'data', label: 'Data do encaminhamento', type: 'date', required: true, value: G.hoje() }, { name: 'motivo', label: 'Motivo (opcional)' }]);
  if (!f) return false;
  await G.api('POST', '/patient-referrals', f); G.toast('Encaminhamento registrado');
  return true;
}
export function iniciarEncaminhadores(g) {
  G = g;
  $('#mzForm').onsubmit = (ev) => { ev.preventDefault(); G.run(relatorio)(); };
  $('#mzInat').onchange = () => G.run(relatorio)();
  $('#mzNovo').onclick = G.run(async () => { const f = await G.ask('Novo encaminhador', '', camposMedico()); if (f) { await G.api('POST', '/referring-physicians', f); G.toast('Encaminhador cadastrado'); await carregarEncaminhadores(); } });
  $('#mzReg').onclick = G.run(async () => { if (await registrarEncaminhado()) await carregarEncaminhadores(); });
}
