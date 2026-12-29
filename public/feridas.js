// Croft — feridas e estomias (ADR-702): lista de trocas, avaliação com medidas e foto, gráfico da cicatrização.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s), todos = (s) => [...document.querySelectorAll(s)];
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const num = (v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const cor = (a) => (['troca_hoje', 'sem_avaliacao', 'parada'].includes(a.codigo) ? 'b-alerta' : 'b-urgente');
let G = null, O = null, atual = null, mats = null;
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), dateStyle: 'short', timeStyle: 'short' });
const opc = (o, vazio = 'Escolha…') => `<option value="">${vazio}</option>${Object.entries(o).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}`;
const avisos = (l) => l.avisos.map((a) => `<span class="badge ${cor(a)}">${esc(a.texto)}</span>`).join(' ');

export async function carregarFeridas() {
  const r = await G.api('GET', `/wounds?situacao=${$('#fdSituacao').value}`), s = r.resumo, abertas = r.situacao === 'abertas'; O = r.opcoes;
  $('#fdResumo').innerHTML = abertas ? `<div><b>${s.total}</b><span>em acompanhamento</span></div><div><b>${s.estomias}</b><span>estomias</span></div><div class="${s.troca_hoje ? 'warn' : ''}"><b>${s.troca_hoje}</b><span>troca hoje</span></div>
    <div class="${s.atrasadas ? 'err' : ''}"><b>${s.atrasadas}</b><span>troca atrasada</span></div><div class="${s.piora ? 'err' : ''}"><b>${s.piora}</b><span>com sinal de piora</span></div><div><b>${s.do_hospital}</b><span>lesões por pressão do hospital</span></div>` : `<div><b>${s.total}</b><span>encerradas</span></div>`;
  $('#fdLista').innerHTML = r.lesoes.length ? G.table([
    ['Paciente', (l) => `<b>${esc(l.paciente.nome)}</b><div class="sub">${esc(l.paciente.prontuario)}</div>`], ['Lesão', (l) => `${esc(l.tipo_nome)}<div class="sub">${esc(l.local)} · desde ${br(l.desde)}</div>`],
    ['Área', (l) => (l.area == null ? '—' : `${num(l.area)} cm²${l.push == null ? '' : `<div class="sub">PUSH ${l.push}</div>`}`)], ['Curativo', (l) => esc(l.curativo ?? '—')],
    abertas ? ['Próxima troca', (l) => br(l.proxima_troca) || '—'] : ['Encerrada', (l) => `${br(l.encerrada.em)}<div class="sub">${esc(l.encerrada.motivo)}</div>`], ['Avisos', (l) => avisos(l) || '—'],
    ['', (l) => `<button type="button" class="sm" data-fd-abrir="${esc(l.paciente.prontuario)}" data-fd-l="${l.id}">Abrir</button>`]], r.lesoes)
    : `<p class="muted estado-vazio">${abertas ? 'Nenhuma ferida ou estomia em acompanhamento.' : 'Nenhuma encerrada.'}</p>`;
  todos('[data-fd-abrir]').forEach((b) => b.onclick = G.run(() => abrirPaciente(b.dataset.fdAbrir, b.dataset.fdL, true)));
  if (atual) await abrirPaciente(atual);
}

const DADOS = [['estagio', 'Estágio', 'estagios'], ['tecido', 'Pior tecido presente', 'tecidos'], ['exsudato', 'Exsudato', 'exsudatos'], ['cor', 'Cor do estoma', 'cores'], ['pele', 'Pele em volta', 'peles']];
const resumoAv = (a) => [a.area != null && `${num(a.comprimento)} × ${num(a.largura)}${a.profundidade != null ? ` × ${num(a.profundidade)}` : ''} cm (${num(a.area)} cm²)`, a.push != null && `PUSH ${a.push}`, a.diametro_mm && `diâmetro ${a.diametro_mm} mm`, a.altura_mm != null && `altura ${a.altura_mm} mm`,
  ...DADOS.map(([k, t, o]) => a[k] && (k === 'estagio' ? O[o][a[k]].toLowerCase() : `${t.toLowerCase()}: ${O[o][a[k]].toLowerCase()}`)), a.dor != null && `dor ${a.dor}`, a.sinais?.length && `sinais: ${a.sinais.map((s) => O.sinais[s].toLowerCase()).join(', ')}`].filter(Boolean).join(' · ');
function graficos(l) {
  const v = l.avaliacoes.filter((a) => !a.anulada).reverse(), serie = (campo, unidade, chave) => ({ campo, unidade, ficha: l.local, pontos: v.filter((a) => a[chave] != null).map((a) => ({ em: a.em, valor: a[chave], codigo: l.codigo })) });
  const s = (l.categoria === 'ferida' ? [serie('Área da ferida', 'cm²', 'area'), serie('Escore PUSH', '0 a 17', 'push')] : [serie('Diâmetro do estoma', 'mm', 'diametro_mm')]).filter((x) => x.pontos.length > 1);
  return s.length ? `<p class="muted small">${l.categoria === 'ferida' ? 'Descendo, a ferida está fechando. O PUSH foi criado para lesão por pressão; nas outras feridas, vale como tendência.' : 'O estoma costuma diminuir nas primeiras semanas: o recorte da bolsa acompanha.'}</p><div class="fi-grafs">${s.map(G.grafico).join('')}</div>` : '';
}
async function abrirPaciente(prontuario, lesao, rolar) {
  const r = await G.api('GET', `/wounds/patient?prontuario=${encodeURIComponent(prontuario)}`); atual = r.paciente.prontuario; O = r.opcoes;
  const abertas = new Set(todos('#fdPaciente details.fd-l[open]').map((d) => d.dataset.l)); if (lesao) { abertas.clear(); abertas.add(lesao); } if (!abertas.size && r.lesoes[0]) abertas.add(r.lesoes[0].id);
  $('#fdPaciente').innerHTML = `<div class="card"><h3>${esc(r.paciente.nome)} <span class="sub">${esc(r.paciente.prontuario)}</span></h3>${r.lesoes.map((l) => `<details class="fd-l" data-l="${l.id}"${abertas.has(l.id) ? ' open' : ''}><summary><b>${esc(l.tipo_nome)}</b> · ${esc(l.local)} ${l.encerrada ? `<span class="badge">Encerrada em ${br(l.encerrada.em)}</span>` : avisos(l)}</summary>
    <p class="sub">${esc(l.codigo)} · desde ${br(l.desde)} · ${l.origem === 'hospital' ? 'surgiu no hospital' : 'veio de fora'}${l.evento ? ` · evento de segurança ${esc(l.evento)}` : ''} · troca a cada ${l.dias_troca} dia(s)${l.proxima_troca ? `, próxima em ${br(l.proxima_troca)}` : ''}</p>
    ${l.observacao ? `<p>${esc(l.observacao)}</p>` : ''}${l.encerrada ? `<p>${esc(l.encerrada.motivo)}${l.encerrada.observacao ? `: ${esc(l.encerrada.observacao)}` : ''}. Encerrada por ${esc(l.encerrada.por)}.</p>`
    : `<div class="actions"><button type="button" class="sm primary" data-fd-av="${l.id}">Avaliar</button> <button type="button" class="sm" data-fd-tr="${l.id}">Só trocar o curativo</button> <button type="button" class="sm" data-fd-fim="${l.id}">Encerrar</button></div>`}
    ${graficos(l)}<h4>Avaliações e trocas</h4><ol class="fd-avs">${l.avaliacoes.map((a) => `<li class="${a.anulada ? 'fd-anulada' : ''}"><div><b>${quando(a.em)}</b> · ${a.tipo === 'troca' ? 'Troca' : 'Avaliação'} · ${esc(a.profissional)}</div>
      ${resumoAv(a) ? `<div>${esc(resumoAv(a))}</div>` : ''}<div>${l.categoria === 'estomia' ? 'Dispositivo' : 'Curativo'}: ${esc(a.curativo)}${a.materiais.length ? ` <span class="sub">(${a.materiais.map((m) => `${num(m.quantidade)} ${esc(m.unidade)} de ${esc(m.nome)}`).join(', ')})</span>` : ''} · próxima em ${br(a.proxima_troca)}</div>
      ${a.observacao ? `<div>${esc(a.observacao)}</div>` : ''}${a.anulada ? `<div class="sub">Anulada por ${esc(a.anulada.por)}: ${esc(a.anulada.motivo)}</div>` : ''}
      <div class="actions">${a.tem_foto ? `<button type="button" class="sm" data-fd-foto="${a.id}">Ver foto</button>` : ''}${a.anulada || l.encerrada ? '' : ` <button type="button" class="sm" data-fd-anula="${a.id}">Anular</button>`}</div><div data-fd-img="${a.id}"></div></li>`).join('')}</ol></details>`).join('') || '<p class="muted estado-vazio">Nenhuma ferida ou estomia registrada para este paciente.</p>'}</div>`;
  if (rolar) $('#fdPaciente').scrollIntoView({ block: 'start', behavior: 'smooth' });
  const L = (id) => r.lesoes.find((l) => l.id === id), refaz = async (m) => { G.toast(m); await carregarFeridas(); };
  todos('[data-fd-av]').forEach((b) => b.onclick = G.run(() => formulario({ prontuario: atual, lesao: L(b.dataset.fdAv), tipo: 'avaliacao' })));
  todos('[data-fd-tr]').forEach((b) => b.onclick = G.run(() => formulario({ prontuario: atual, lesao: L(b.dataset.fdTr), tipo: 'troca' })));
  todos('[data-fd-fim]').forEach((b) => b.onclick = G.run(async () => {
    const l = L(b.dataset.fdFim), fora = l.categoria === 'ferida' ? 'revertida' : 'cicatrizada';
    const f = await G.ask(`Encerrar: ${l.tipo_nome}`, `<p>${esc(l.local)}. Depois de encerrada, não recebe mais avaliação.</p>`, [{ name: 'motivo', label: 'Motivo', options: Object.entries(O.fins).filter(([k]) => k !== fora) }, { name: 'data', label: 'Data', type: 'date', value: G.hoje(), required: true }, { name: 'observacao', label: 'Observação (obrigatória em "Outro" e em registro por engano)' }]);
    if (!f) return; await G.api('POST', `/wounds/${l.id}/close`, { motivo: f.motivo, data: f.data, ...(f.observacao ? { observacao: f.observacao } : {}) }); await refaz('Encerrada');
  }));
  todos('[data-fd-anula]').forEach((b) => b.onclick = G.run(async () => {
    const f = await G.ask('Anular a avaliação', '<p>Ela sai do gráfico e dos avisos, mas continua à vista com o motivo. O material já baixado do estoque não volta: ao refazer, não informe de novo.</p>', [{ name: 'motivo', label: 'O que estava errado', required: true, minlength: 5 }]);
    if (!f) return; await G.api('POST', `/wounds/assessments/${b.dataset.fdAnula}/void`, f); await refaz('Avaliação anulada');
  }));
  todos('[data-fd-foto]').forEach((b) => b.onclick = G.run(async () => {
    const el = $(`[data-fd-img="${b.dataset.fdFoto}"]`); if (el.firstChild) { el.innerHTML = ''; b.textContent = 'Ver foto'; return; }
    const url = URL.createObjectURL(await G.apiBlob(`/wounds/assessments/${b.dataset.fdFoto}/photo`)); el.innerHTML = `<img class="fd-foto" src="${url}" alt="Foto da lesão nesta avaliação">`; b.textContent = 'Fechar foto';
  }));
}

/** Reduz a foto no próprio aparelho até caber em 400 KB. */
async function reduzir(arquivo) {
  const img = await createImageBitmap(arquivo);
  for (const [lado, q] of [[1280, 0.82], [1024, 0.75], [800, 0.7], [640, 0.6]]) {
    const k = Math.min(1, lado / Math.max(img.width, img.height)), c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q)); if (b.size <= 400 * 1024) return b;
  }
  throw new Error('A foto é grande demais: tire de novo');
}
const base64 = (b) => new Promise((ok, erro) => { const f = new FileReader(); f.onload = () => ok(String(f.result).split(',')[1]); f.onerror = erro; f.readAsDataURL(b); });

/** Formulário único: lesão nova (sem `lesao`), avaliação completa ou só a troca. */
async function formulario({ prontuario, lesao, tipo }) {
  if (!O) O = (await G.api('GET', '/wounds')).opcoes;
  mats = (await G.api('GET', '/wounds/materials')).itens;
  const profs = (G.catalogo()?.profissionais ?? []).filter((p) => ['enfermeiro', 'medico'].includes(p.categoria)), lembrado = sessionStorage.getItem('lsFeridaProf'), ult = lesao?.avaliacoes.find((a) => !a.anulada);
  const n = (nome, rot, max, passo = '0.1', min = 0) => `<label>${rot} <input name="${nome}" type="number" inputmode="decimal" min="${min}" max="${max}" step="${passo}"></label>`;
  const sel = (nome, rot, o) => `<label>${rot} <select name="${nome}">${opc(O[o])}</select></label>`;
  const novo = !lesao, d = $('#fdForm'); d.hidden = false;
  d.innerHTML = `<form class="card fd-form"><h3>${novo ? 'Nova ferida ou estomia' : `${tipo === 'troca' ? 'Troca' : 'Avaliação'}: ${esc(lesao.tipo_nome)}, ${esc(lesao.local)}`}</h3>
    ${novo ? `<div class="fd-campos"><label>Prontuário <input name="prontuario" required maxlength="40" value="${esc(prontuario ?? '')}"></label><label>Tipo <select name="tipo" required><option value="">Escolha…</option><optgroup label="Feridas">${opc(O.feridas).replace(/^.*?<\/option>/, '')}</optgroup><optgroup label="Estomias">${opc(O.estomias).replace(/^.*?<\/option>/, '')}</optgroup></select></label>
      <label>Local no corpo <input name="local" required minlength="2" maxlength="120" placeholder="Ex.: região sacral"></label><label>Onde surgiu <select name="origem" required>${opc({ hospital: 'Neste hospital', fora: 'Já veio com ela' })}</select></label>
      <label>Desde <input name="desde" type="date" required max="${G.hoje()}" value="${G.hoje()}"></label><label>Trocar a cada (dias) <input name="dias_troca" type="number" min="1" max="60" step="1" value="2" required></label></div>
      <p class="aviso-faixa" data-fd-evento hidden>Lesão por pressão que surgiu no hospital: o evento de segurança do paciente é aberto junto.</p>` : ''}
    <div class="fd-campos"><label>Quem avaliou <select name="profissional_id" required><option value="">Escolha…</option>${profs.map((p) => `<option value="${p.id}"${p.id === lembrado ? ' selected' : ''}>${esc(p.nome)}</option>`).join('')}</select></label></div>
    ${tipo === 'troca' ? '' : `<div class="fd-campos" data-fd-so="ferida">${n('comprimento', 'Comprimento (cm)', 100)}${n('largura', 'Largura (cm)', 100)}${n('profundidade', 'Profundidade (cm)', 50)}<label data-fd-pressao>Estágio <select name="estagio">${opc(O.estagios)}</select></label>${sel('tecido', 'Pior tecido presente', 'tecidos')}${sel('exsudato', 'Exsudato', 'exsudatos')}</div>
      <div class="fd-campos" data-fd-so="estomia">${n('diametro_mm', 'Diâmetro (mm)', 150, '1', 1)}${n('altura_mm', 'Altura (mm; negativa se retraído)', 150, '1', -30)}${sel('cor', 'Cor do estoma', 'cores')}${sel('pele', 'Pele em volta', 'peles')}</div>
      <div class="fd-campos">${n('dor', 'Dor (0 a 10)', 10, '1')}</div><fieldset class="fd-sinais"><legend>Sinais de infecção</legend>${Object.entries(O.sinais).map(([k, v]) => `<label><input type="checkbox" name="sinais" value="${k}"> ${esc(v)}</label>`).join('')}</fieldset>`}
    <div class="fd-campos"><label class="fd-largo"><span data-fd-cur>Curativo feito</span> <input name="curativo" required minlength="2" maxlength="300" value="${esc(ult?.curativo ?? '')}"></label><label>Próxima troca <input name="proxima_troca" type="date" min="${G.hoje()}" value="${G.somaDias(G.hoje(), lesao?.dias_troca ?? 2)}" required></label></div>
    <div class="fd-mats" data-fd-mats></div><div class="toolbar"><button type="button" data-fd-mais${mats.length ? '' : ' hidden'}>Incluir material do estoque</button></div>
    <div class="fd-campos"><label>Foto <input name="foto" type="file" accept="image/*" capture="environment"></label><label class="fd-largo">Observação <textarea name="observacao" rows="2" maxlength="1000"></textarea></label></div>
    <p class="muted small">A foto é reduzida no aparelho e só a equipe a vê. Combine com o paciente antes de fotografar.</p>
    <div class="actions"><button class="primary">Gravar</button> <button type="button" data-fd-sair>Cancelar</button></div></form>`;
  const f = d.querySelector('form'), q = (s) => f.querySelector(s), fechar = () => { d.innerHTML = ''; d.hidden = true; };
  const ajustar = () => {
    const t = lesao?.tipo ?? f.elements.tipo.value, est = t in O.estomias, fer = t in O.feridas;
    f.querySelectorAll('[data-fd-so]').forEach((x) => { x.hidden = x.dataset.fdSo === 'estomia' ? !est : est; });
    if (q('[data-fd-pressao]')) q('[data-fd-pressao]').hidden = t !== 'pressao';
    q('[data-fd-cur]').textContent = est ? 'Dispositivo ou bolsa' : 'Curativo feito';
    if (novo) q('[data-fd-evento]').hidden = !(t === 'pressao' && f.elements.origem.value === 'hospital');
    // só pede o que está na tela: campo obrigatório escondido travaria o envio
    const pede = { comprimento: fer, largura: fer, tecido: fer, exsudato: fer, estagio: t === 'pressao', cor: est, pele: est };
    if (tipo !== 'troca') Object.entries(pede).forEach(([k, v]) => { f.elements[k].required = v; });
  };
  ajustar(); if (novo) { f.elements.tipo.onchange = f.elements.origem.onchange = ajustar; f.elements.dias_troca.oninput = () => { const v = Number(f.elements.dias_troca.value); if (v >= 1 && v <= 60) f.elements.proxima_troca.value = G.somaDias(G.hoje(), v); }; }
  q('[data-fd-mais]').onclick = () => { const l = document.createElement('div'); l.className = 'fd-mat';
    l.innerHTML = `<label>Material <select data-m required><option value="">Escolha…</option>${mats.map((m) => `<option value="${m.id}">${esc(m.nome)} (${num(m.disponivel)} ${esc(m.unidade)})</option>`).join('')}</select></label><label>Quantidade <input data-q type="number" min="0.001" step="any" value="1" required></label><button type="button" class="sm">Tirar</button>`;
    l.querySelector('button').onclick = () => l.remove(); q('[data-fd-mats]').append(l); l.querySelector('select').focus(); };
  q('[data-fd-sair]').onclick = fechar;
  f.onsubmit = (ev) => { ev.preventDefault(); const bt = ev.submitter; if (bt) bt.disabled = true;
    G.run(async () => {
      try {
        const e = f.elements, v = (k) => (e[k] && !e[k].closest('[hidden]') && e[k].value !== '' ? e[k].value : undefined), nu = (k) => (v(k) === undefined ? undefined : Number(v(k)));
        const av = { profissional_id: e.profissional_id.value, tipo, curativo: e.curativo.value, proxima_troca: e.proxima_troca.value, observacao: v('observacao'), materiais: [...f.querySelectorAll('.fd-mat')].map((l) => ({ item_id: l.querySelector('[data-m]').value, quantidade: Number(l.querySelector('[data-q]').value) })),
          ...Object.fromEntries(['comprimento', 'largura', 'profundidade', 'diametro_mm', 'altura_mm', 'dor'].map((k) => [k, nu(k)])), ...Object.fromEntries(DADOS.map(([k]) => [k, v(k)])), sinais: [...f.querySelectorAll('[name=sinais]:checked')].map((x) => x.value) };
        if (e.foto.files[0]) av.foto = { mime: 'image/jpeg', conteudo: await base64(await reduzir(e.foto.files[0])) };
        sessionStorage.setItem('lsFeridaProf', av.profissional_id);
        const r = novo ? await G.api('POST', '/wounds', { ...Object.fromEntries(['prontuario', 'tipo', 'local', 'origem', 'desde'].map((k) => [k, e[k].value])), dias_troca: Number(e.dias_troca.value), avaliacao: av }) : await G.api('POST', `/wounds/${lesao.id}/assessments`, av);
        fechar(); G.toast(novo ? `${r.codigo} registrada${r.evento ? ` e notificada (${r.evento})` : ''}` : tipo === 'troca' ? 'Troca registrada' : 'Avaliação registrada');
        atual = null; await carregarFeridas(); await abrirPaciente(r.paciente.prontuario, r.id, true);
      } finally { if (bt?.isConnected) bt.disabled = false; }
    })(); };
  d.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
/** g: base das telas + { catalogo, grafico, apiBlob } */
export function iniciarFeridas(g) {
  G = g;
  $('#fdSituacao').onchange = G.run(carregarFeridas);
  $('#fdNova').onclick = G.run(() => formulario({ tipo: 'avaliacao', prontuario: atual }));
  $('#fdBusca').onsubmit = (ev) => { ev.preventDefault(); G.run(() => abrirPaciente($('#fdPront').value.trim(), null, true))(); };
}
