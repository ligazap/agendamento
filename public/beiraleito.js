// Croft — checagem da medicação pela pulseira (ADR-701): ler, conferir e administrar, pensado para o celular; relatório e exigência do hospital.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, camera = false, exigir = false;
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const CHECK = [['tempo_infusao', 'Tempo de infusão conferido'], ['dose', 'Dose do rótulo igual à prescrita'], ['via', 'Via certa'], ['validade', 'Bolsa íntegra e na validade'], ['acesso_venoso', 'Acesso venoso com refluxo']];

function limpar(foco = true) { camera = false; $('#bdlPulseira').value = $('#bdlEtiqueta').value = ''; $('#bdlResultado').innerHTML = ''; if (foco) $('#bdlPulseira').focus(); }
function mostrar(classe, titulo, corpo) { const r = $('#bdlResultado'); r.innerHTML = `<div class="bdl-res ${classe}" role="${classe === 'bdl-nao' ? 'alert' : 'status'}"><h3>${titulo}</h3>${corpo}</div>`; r.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }

async function conferir() {
  const r = await G.api('POST', '/bedside/scan', { pulseira: $('#bdlPulseira').value, etiqueta: $('#bdlEtiqueta').value, meio: camera ? 'camera' : 'leitor' });
  if (navigator.vibrate) navigator.vibrate(r.ok ? 80 : [200, 80, 200]);
  if (!r.ok) {
    // a etiqueta barrada não pode sobrar no campo: a próxima pulseira seria conferida com ela
    camera = false; $('#bdlPulseira').value = $('#bdlEtiqueta').value = ''; if (matchMedia('(pointer: fine)').matches) $('#bdlPulseira').focus({ preventScroll: true });
    mostrar('bdl-nao', 'Não administre', `<p>${esc(r.mensagem)}.</p><p class="small">A tentativa ficou registrada.</p><p><button type="button" id="bdlDeNovo" class="primary">Ler de novo</button></p>`);
    $('#bdlDeNovo').onclick = () => limpar(); await relatorio(); return;
  }
  const p = r.paciente, quimio = r.tipo === 'quimioterapia', profs = (c) => (G.catalogo()?.profissionais ?? []).filter((x) => c.includes(x.categoria)).map((x) => `<option value="${x.id}">${esc(x.nome)}</option>`).join('');
  mostrar('bdl-sim', 'Confere: pode administrar', `<p class="bdl-pac"><b>${esc(p.nome)}</b><span class="sub">${esc(p.prontuario)}${p.nascimento ? ` · nasc. ${esc(p.nascimento.split('-').reverse().join('/'))}` : ''}</span></p>
    ${p.alergias.length ? `<p class="bdl-alerg">Alergia: ${p.alergias.map((a) => `${esc(a.substancia)} (${esc(a.gravidade)})`).join(', ')}</p>` : '<p class="small muted">Sem alergia registrada.</p>'}
    <p class="bdl-med"><b>${esc(r.medicamento)} ${esc(r.dose)}</b><span class="sub">${esc(r.via)}${r.infusao ? ` · ${esc(r.infusao)}` : ''}${r.horario ? ` · das ${quando(r.horario)}` : ` · bolsa ${esc(r.bolsa)}, vence ${quando(r.validade)}`}</span></p>
    ${r.avisos.map((a) => `<p class="aviso-faixa">${esc(a)}</p>`).join('')}
    <form id="bdlForm">${quimio ? `<fieldset class="bdl-check"><legend>Confira com o segundo profissional</legend>${CHECK.map(([k, t]) => `<label><input type="checkbox" name="${k}" required> ${esc(t)}</label>`).join('')}</fieldset>
      <label>Quem administra <select name="profissional_id" required><option value="">Escolha…</option>${profs(['enfermeiro'])}</select></label>
      <label>Quem confere <select name="conferente_id" required><option value="">Escolha…</option>${profs(['enfermeiro', 'farmaceutico', 'medico'])}</select></label>`
    : r.alta_vigilancia ? '<label>Alta vigilância: segunda checagem por <input name="segunda" required minlength="3" maxlength="120" autocomplete="off"></label>' : ''}
      <div class="actions"><button class="primary">${quimio ? 'Iniciar a infusão' : 'Administrei agora'}</button> ${quimio ? '' : '<button type="button" id="bdlNaoDei">Não foi administrado</button>'} <button type="button" id="bdlCancela">Cancelar</button></div></form>`);
  $('#bdlCancela').onclick = () => limpar();
  const fim = async (m) => { G.toast(m); limpar(); await relatorio(); };
  $('#bdlForm').onsubmit = (ev) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target)), b = ev.submitter; if (b) b.disabled = true;
    G.run(async () => {
      try {
        if (quimio) {
          await G.api('POST', '/nursing/administrations', { item_id: r.item_id, dose_mg: r.dose_mg, leitura_id: r.leitura_id, profissional_id: f.profissional_id, conferente_id: f.conferente_id,
            checagem: { paciente: true, droga: true, ...Object.fromEntries(CHECK.map(([k]) => [k, f[k] === 'on'])) } });
          await fim(`${r.medicamento} em infusão`);
        } else {
          await G.api('POST', `/med-orders/${r.prescricao_id}/administrations`, { horario: r.horario, administrado: true, leitura_id: r.leitura_id, ...(f.segunda ? { segunda_checagem: f.segunda } : {}) });
          await fim('Medicação checada');
        }
      } finally { if (b?.isConnected) b.disabled = false; }
    })(); };
  if ($('#bdlNaoDei')) $('#bdlNaoDei').onclick = G.run(async () => {
    const f = await G.ask('Não foi administrado', `<p>${esc(r.medicamento)} ${esc(r.dose)} de ${esc(p.nome)}</p>`, [{ name: 'motivo', label: 'Motivo', required: true }]);
    if (!f) return; await G.api('POST', `/med-orders/${r.prescricao_id}/administrations`, { horario: r.horario, administrado: false, motivo: f.motivo }); await fim('Registrado como não administrado');
  });
}

async function relatorio() {
  const r = await G.api('GET', `/bedside/report?${new URLSearchParams({ de: $('#bdlDe').value, ate: $('#bdlAte').value })}`), pct = r.com_leitura_pct;
  exigir = r.politica.exigir;
  $('#bdlPolitica').innerHTML = `${exigir ? 'O hospital exige a leitura: sem ela, só com o motivo escrito.' : 'A leitura é recomendada, mas o hospital ainda não a exige.'}${G.getMe()?.papel === 'admin' ? ` <button type="button" class="sm" id="bdlExigir">${exigir ? 'Deixar de exigir' : 'Passar a exigir'}</button>` : ''}`;
  if ($('#bdlExigir')) $('#bdlExigir').onclick = G.run(async () => {
    const quer = !exigir;
    if (!await G.ask(quer ? 'Exigir a leitura' : 'Deixar de exigir a leitura', quer ? '<p>Toda administração passa a pedir a leitura da pulseira e da etiqueta, ou o motivo de não ler. Confira antes se as pulseiras e etiquetas já são impressas.</p>' : '<p>A leitura volta a ser opcional.</p>', [])) return;
    await G.api('PUT', '/bedside/policy', { exigir: quer }); G.toast('Regra alterada'); await relatorio();
  });
  $('#bdlResumo').innerHTML = `<div><b>${r.administradas}</b><span>administrações</span></div><div><b>${pct == null ? '—' : `${String(pct).replace('.', ',')}%`}</b><span>com leitura</span></div>
    <div class="${r.bloqueios_total ? 'err' : ''}"><b>${r.bloqueios_total}</b><span>erros barrados</span></div><div class="${r.com_motivo ? 'warn' : ''}"><b>${r.com_motivo}</b><span>sem leitura, com motivo</span></div>`;
  $('#bdlBarradas').innerHTML = r.barradas.length ? `<p class="muted small">${r.bloqueios.map((b) => `${esc(b.nome)}: ${b.total}`).join(' · ')}</p>${G.table([['Quando', (x) => quando(x.em)], ['Motivo', (x) => `<b>${esc(x.nome)}</b><div class="sub">${esc(x.mensagem)}</div>`],
    ['Pulseira de', (x) => esc(x.paciente ?? '—')], ['Etiqueta', (x) => esc(x.etiqueta)], ['Quem leu', (x) => esc(x.por)]], r.barradas)}` : '<p class="muted estado-vazio">Nenhum erro barrado no período.</p>';
  $('#bdlSem').innerHTML = r.sem_leitura.length ? G.table([['Quando', (x) => quando(x.em)], ['Paciente', (x) => esc(x.paciente)], ['Medicação', (x) => esc(x.medicamento)], ['Motivo', (x) => esc(x.motivo)], ['Quem', (x) => esc(x.por)]], r.sem_leitura)
    : '<p class="muted estado-vazio">Nenhuma administração com motivo de não ler.</p>';
}
export async function carregarBeiraLeito() {
  if (!$('#bdlAte').value) { $('#bdlAte').value = G.hoje(); $('#bdlDe').value = G.somaDias(G.hoje(), -29); }
  await relatorio();
  if (matchMedia('(pointer: fine)').matches) $('#bdlPulseira').focus();
}
/** Quem administra fora desta tela: se o hospital exige a leitura, pede o motivo. `null` = desistiu; '' = não precisa. */
export async function motivoSemLeitura() {
  if (!(await G.api('GET', '/bedside/policy')).exigir) return '';
  const f = await G.ask('Sem ler a pulseira', '<p>O hospital exige a leitura da pulseira e da etiqueta, em Checagem pela pulseira. Para seguir sem ler, escreva o motivo.</p>', [{ name: 'motivo', label: 'Por que não foi possível ler', required: true, minlength: 5 }]);
  return f ? f.motivo : null;
}
export async function imprimirEtiquetas(data) {
  const pag = window.open('', '_blank');   // aberta já no clique, senão o navegador bloqueia
  try {
    const r = await fetch(`/api/v1/med-schedule/labels?data=${data}`, { headers: { authorization: `Bearer ${G.chave()}` } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.erro?.mensagem ?? 'Não foi possível gerar as etiquetas');
    const href = URL.createObjectURL(new Blob([await r.text()], { type: 'text/html' }));
    if (pag) pag.location = href; else Object.assign(document.createElement('a'), { href, download: `etiquetas-${data}.html` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
  } catch (e) { pag?.close(); throw e; }
}
/** g: base das telas + { lerCodigo, catalogo } */
export function iniciarBeiraLeito(g) {
  G = g;
  $('#bdlForm0').onsubmit = (ev) => { ev.preventDefault();
    // o leitor USB digita e aperta Enter: na pulseira, passa para a etiqueta
    if (!$('#bdlPulseira').value.trim()) return $('#bdlPulseira').focus();
    if (!$('#bdlEtiqueta').value.trim()) return $('#bdlEtiqueta').focus();
    G.run(conferir)(); };
  document.querySelectorAll('#bdlForm0 [data-bdl-cam]').forEach((b) => b.onclick = G.run(async () => {
    const v = await G.lerCodigo(b.dataset.bdlCam === 'bdlPulseira' ? 'Aponte para a pulseira' : 'Aponte para a etiqueta da medicação'); if (!v) return;
    camera = true; $(`#${b.dataset.bdlCam}`).value = v;
    if ($('#bdlPulseira').value.trim() && $('#bdlEtiqueta').value.trim()) await conferir();
  }));
  $('#bdlLimpar').onclick = () => limpar();
  $('#bdlPeriodo').onsubmit = (ev) => { ev.preventDefault(); G.run(relatorio)(); };
}
