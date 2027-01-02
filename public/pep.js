// Croft — prontuário em abas (ADR-707): faixa fixa do paciente, abas por área (resumo, evoluções, tratamento, exames, estadiamento,
// navegação, cuidados, linha do tempo, anexos e acessos). Os blocos #pp* continuam sendo desenhados por ppAbrir, em app.js; aqui
// ficam a faixa, a troca de abas e o que cada aba mostra a mais, buscado só quando a aba é aberta.
import { metasTexto as metasPreparo } from './prehabilitacao.js';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Idade em anos, meses e dias. */
export function idadeCompleta(nasc, hoje) {
  if (!nasc) return '';
  const [a, m, d] = nasc.split('-').map(Number), [A, M, D] = hoje.split('-').map(Number);
  let anos = A - a, meses = M - m, dias = D - d;
  if (dias < 0) { meses -= 1; dias += new Date(Date.UTC(A, M - 1, 0)).getUTCDate(); }
  if (meses < 0) { anos -= 1; meses += 12; }
  return anos < 0 ? '' : `${anos} a ${meses} m ${Math.max(0, dias)} d`;
}
export const iniciais = (nome) => { const p = String(nome ?? '').trim().split(/\s+/); return ((p[0]?.[0] ?? '') + (p.length > 1 ? p.at(-1)[0] : '')).toUpperCase(); };

// ------------------------------------------------------------------ o que entra em cada aba, pelo tipo do registro na linha do tempo
const GRUPOS = {
  tratamento: [['quimio', 'Quimioterapia e infusão', ['quimioterapia', 'quimio_oral', 'imunoterapia', 'consentimento_qt', 'toxicidade', 'reacao_infusional']],
    ['radio', 'Radioterapia', ['radioterapia']], ['cirurgia', 'Cirurgia', ['cirurgia', 'anestesia']],
    ['suporte', 'Suporte ao tratamento', ['antiemetico', 'gcsf', 'protecao_ossea', 'dessensibilizacao', 'profilaxia_infecciosa', 'transfusao', 'cateter', 'lise_tumoral', 'khorana']]],
  exames: [['patologia', 'Patologia', ['patologia']], ['laboratorio', 'Laboratório', ['laboratorio', 'marcador', 'hepatite_b']],
    ['molecular', 'Biomarcadores e genética', ['biomarcador', 'oncogenetica']], ['resposta', 'Resposta e rastreamento', ['recist', 'rastreamento']], ['cardio', 'Cardio-oncologia', ['cardio', 'qtc']]],
  cuidados: [['nutricao', 'Nutrição', ['nutricao', 'dieta']], ['sintomas', 'Dor, distress e paliativos', ['dor', 'distress', 'paliativo', 'diretiva_antecipada']],
    ['enfermagem', 'Enfermagem', ['ferida', 'escala_risco', 'linfedema', 'vacina']], ['infeccao', 'Infecção', ['antimicrobiano', 'iras']],
    ['urgencia', 'Urgência e eventos', ['pronto_atendimento', 'sos', 'reacao_adversa']], ['outros', 'Outros cuidados', ['oncofertilidade', 'sobrevivencia', 'g8', 'pesquisa_clinica', 'reuniao_multidisciplinar']]],
};
const TIPOS = Object.fromEntries(Object.entries(GRUPOS).map(([k, gs]) => [k, gs.flatMap((g) => g[2])]));
const ABAS = [['resumo', 'Resumo'], ['evolucoes', 'Evoluções'], ['tratamento', 'Tratamento'], ['exames', 'Exames'], ['estadiamento', 'Estadiamento'],
  ['navegacao', 'Navegação'], ['cuidados', 'Cuidados'], ['linha', 'Linha do tempo'], ['anexos', 'Anexos'], ['acessos', 'Acessos']];
const LIMITE = 300;   // a linha do tempo traz os 300 registros mais recentes

let G = null, A = null;   // A: paciente aberto { r, tl, aba, sub, cache, foto }
const carregando = '<p class="muted estado-carregando" role="status">Carregando…</p>';
const vazio = (t) => `<p class="muted estado-vazio">${esc(t)}</p>`;
const selo = (t, tom) => `<span class="fp-alerta-chip tom-${tom}">${esc(t)}</span>`;
const doTipo = (tipos) => A.tl.anteriores.filter((e) => tipos.includes(e.tipo));
const agendaDele = () => (A.cache.agenda ??= G.api('GET', `/patients/${A.r.paciente.id}/appointments?limite=300`).catch((e) => { A.cache.agenda = null; throw e; }));

// ------------------------------------------------------------------ faixa do paciente
function alertas(r) {
  const a = r.alergias, l = [];
  l.push(a.situacao === 'com_alergias' ? selo(`⚠ Alergia: ${a.ativas.map((x) => x.substancia).join(', ')}`, 'alerta') : a.situacao === 'nega' ? selo('Nega alergias', 'ok') : selo('Alergias não verificadas', 'alerta'));
  (r.precaucoes ?? []).forEach((p) => l.push(selo(G.precaucao(p.tipo), 'alerta')));
  if (r.diretiva_antecipada) l.push(selo(r.diretiva_antecipada.texto, 'alerta'));
  if (r.em_quimioterapia) l.push(selo('Em quimioterapia', 'info'));
  (r.riscos?.alertas ?? []).forEach((x) => l.push(selo(x, 'atencao')));
  return l.join('');
}
function desenharFaixa() {
  const { r, tl } = A, p = r.paciente, nome = p.nome_social || p.nome;
  const dado = (rot, v) => (v ? `<span><small>${rot}</small> ${esc(v)}</span>` : '');
  $('#peIdent').innerHTML = `<span class="pe-foto" id="peFoto" aria-hidden="true">${esc(iniciais(nome))}</span>
    <div class="pe-quem"><h3>${esc(nome)}${p.nome_social ? ` <small>(nome civil: ${esc(p.nome)})</small>` : ''}</h3>
      <p class="pe-dados">${dado('CPF', p.cpf_mascarado)}${dado('Idade', idadeCompleta(p.nascimento, G.hoje()))}${dado('Nasc.', dataBR(p.nascimento))}${
        dado('Sexo', { F: 'feminino', M: 'masculino' }[p.sexo])}${dado('Convênio', [p.convenio, p.plano].filter(Boolean).join(' · '))}${dado('Prontuário', p.prontuario)}</p>
      <div class="fp-alertas">${alertas(r)}</div></div>`;
  $('#peProximos').textContent = `Próximos (${tl.agendados.length})`;
  if (!p.tem_foto) return;
  const id = p.id;
  if (A.foto) { $('#peFoto').innerHTML = `<img src="${A.foto}" alt="">`; return; }
  G.apiBlob(`/patients/${id}/foto`).then((b) => { if (A?.r.paciente.id !== id) return; A.foto = URL.createObjectURL(b); $('#peFoto').innerHTML = `<img src="${A.foto}" alt="">`; }).catch(() => {});
}

// ------------------------------------------------------------------ próximos e anteriores sem sair do prontuário
const dialogo = (titulo, corpo) => G.ask(titulo, `<div class="pe-dialogo">${corpo}</div>`, []);
async function verAgenda(futuros) {
  const { agendamentos: l } = await agendaDele(), agora = Date.now();
  const abertos = ['agendado', 'confirmado', 'em_atendimento'];
  const sel = futuros ? l.filter((a) => abertos.includes(a.status) && new Date(a.fim ?? a.inicio).getTime() >= agora).reverse() : l.filter((a) => a.status === 'realizado');
  await dialogo(futuros ? 'Próximos agendamentos' : 'Atendimentos anteriores', `<p class="muted small">${esc(A.r.paciente.nome)} · ${sel.length} ${futuros ? 'agendamento(s) em aberto' : 'atendimento(s) realizado(s)'}</p>${
    sel.length ? G.table([['Data', (a) => esc(G.dataHoraAno(a.inicio))], ['Profissional', (a) => esc(a.prestador?.nome ?? a.sala ?? '—')], ['Especialidade', (a) => esc(a.especialidade ?? '—')],
      ['Serviço', (a) => `${esc(a.servico)}<div class="sub">${esc(a.protocolo)}</div>`], ...(futuros ? [['Situação', (a) => G.badge(a.status)]] : [])], sel)
      : vazio(futuros ? 'Nenhum agendamento em aberto.' : 'Nenhum atendimento realizado.')}`);
}

// ------------------------------------------------------------------ abas
const contagem = () => ({ evolucoes: A.r.evolucoes.length, tratamento: doTipo(TIPOS.tratamento).length, exames: doTipo(TIPOS.exames).length,
  estadiamento: doTipo(['diagnostico_cancer']).length, cuidados: doTipo(TIPOS.cuidados).length, anexos: A.r.paciente.anexos });
function desenharAbas() {
  const n = contagem(), lista = ABAS.filter(([k]) => k !== 'acessos' || G.getMe()?.papel === 'admin');
  $('#peAbas').innerHTML = lista.map(([k, t]) => `<button type="button" role="tab" id="peAba-${k}" data-pe-aba="${k}" aria-controls="pePainel-${k}" aria-selected="${A.aba === k}" tabindex="${A.aba === k ? 0 : -1}">${t}${
    n[k] ? ` <span class="pe-n">${n[k]}</span>` : ''}</button>`).join('');
  const bs = [...$('#peAbas').children];
  bs.forEach((b, i) => {
    b.onclick = () => abrirAba(b.dataset.peAba);
    b.onkeydown = (ev) => {
      const alvo = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: bs.length - 1 }[ev.key];
      if (alvo === undefined) return;
      ev.preventDefault(); const x = bs[(alvo + bs.length) % bs.length]; x.click(); $(`#peAba-${x.dataset.peAba}`).focus();
    };
  });
}
function abrirAba(k) {
  const rolar = A.aba !== k;
  A.aba = k;
  $('#peAbas').querySelectorAll('[role=tab]').forEach((b) => { const s = b.dataset.peAba === k; b.setAttribute('aria-selected', String(s)); b.tabIndex = s ? 0 : -1; if (s && rolar) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
  document.querySelectorAll('#ppCorpo [data-pe-painel]').forEach((x) => { x.hidden = x.dataset.pePainel !== k; });
  // quem estava no meio de uma aba longa começa a próxima pelo topo, com a faixa já no lugar
  const topo = $('#ppCorpo').getBoundingClientRect().top + scrollY - (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0);
  if (rolar && scrollY > topo) scrollTo({ top: topo });
  G.run(async () => { await MONTAR[k]?.(); })();
}

/** Registros de uma aba, com um botão por grupo (só os que têm registro). */
function registros(aba, box, textoVazio) {
  const gs = GRUPOS[aba].map(([id, nome, tipos]) => ({ id, nome, l: doTipo(tipos) })).filter((g) => g.l.length);
  if (!gs.some((g) => g.id === A.sub[aba])) A.sub[aba] = '';
  const sel = A.sub[aba], l = sel ? gs.find((g) => g.id === sel).l : doTipo(TIPOS[aba]);
  box.innerHTML = `${gs.length > 1 ? `<div class="pe-grupos" role="group" aria-label="Filtrar por área"><button type="button" class="sm" data-pe-g="" aria-pressed="${!sel}">Todos <span class="pe-n">${doTipo(TIPOS[aba]).length}</span></button>${
    gs.map((g) => `<button type="button" class="sm" data-pe-g="${g.id}" aria-pressed="${sel === g.id}">${esc(g.nome)} <span class="pe-n">${g.l.length}</span></button>`).join('')}</div>` : ''}
    ${G.linhaTabela(l, textoVazio)}${A.tl.eventos.length >= LIMITE ? `<p class="muted small">Aparecem os ${LIMITE} registros mais recentes do prontuário.</p>` : ''}`;
  box.querySelectorAll('[data-pe-g]').forEach((b) => b.onclick = () => { A.sub[aba] = b.dataset.peG; registros(aba, box, textoVazio); box.querySelector(`[data-pe-g="${A.sub[aba]}"]`)?.focus(); });
}
const campo = (rot, v) => `<div><dt>${esc(rot)}</dt><dd>${v ? esc(v) : '<span class="muted">—</span>'}</dd></div>`;
const atalho = (tab, texto) => `<button type="button" class="sm" data-pe-ir="${tab}">${esc(texto)}</button>`;
const ligarAtalhos = (box) => box.querySelectorAll('[data-pe-ir]').forEach((b) => b.onclick = () => G.irPara(b.dataset.peIr));
/** Busca uma vez por paciente; se ele mudou no meio, descarta. */
async function buscar(chave, caminho, box, desenhar) {
  const dono = A;
  if (dono.cache[chave] === undefined) {
    box.innerHTML = carregando;
    try { dono.cache[chave] = await G.api('GET', caminho); } catch (e) { if (A === dono) box.innerHTML = e.code === 'PLANO_NAO_CONTRATADO' ? '' : `<p class="estado-erro" role="alert">${esc(e.message)}</p>`; return; }
  }
  if (A === dono) { desenhar(dono.cache[chave]); ligarAtalhos(box); }
}

const MONTAR = {
  evolucoes: filtrarEvolucoes,
  async tratamento() {
    registros('tratamento', $('#peTratLista'), 'Nenhum tratamento registrado: prescrições de quimioterapia, cursos de radioterapia e cirurgias aparecem aqui.');
    await buscar('ciclos', `/chemo-cycles/patient?prontuario=${encodeURIComponent(A.r.paciente.prontuario)}`, $('#peCiclos'), (d) => {
      $('#peCiclos').innerHTML = (d.planos ?? []).map((p) => {
        // um ciclo pode ter mais de um dia de aplicação (D1, D8…): só conta como feito com todos os dias realizados
        const ags = p.agendamentos.filter((x) => !['cancelado', 'reagendado'].includes(x.status)), nums = [...new Set(ags.map((x) => x.ciclo))].sort((x, y) => x - y);
        const cs = nums.map((n) => { const l = ags.filter((x) => x.ciclo === n); return { n, l, feito: l.every((x) => x.status === 'realizado') }; });
        return `<article class="pe-cartao"><header><h4>${esc(p.protocolo.nome)}</h4>${G.badge(p.status)}<span class="sub">${esc(p.codigo)} · a cada ${esc(p.intervalo_dias)} dias</span></header>
          <p class="small">${cs.filter((c) => c.feito).length} de ${esc(p.ciclos)} ciclo(s) realizado(s)${p.contagem.faltas ? ` · ${esc(p.contagem.faltas)} falta(s)` : ''}</p>
          <ol class="pe-ciclos" aria-label="Ciclos">${cs.map((c) => `<li class="${c.feito ? 'is-feito' : ''}"><b>C${esc(c.n)}</b>${c.l.map((x) => `<small>D${esc(x.dia)} · ${esc(G.dataHoraAno(x.inicio).slice(0, 10))} · ${esc(G.textoSituacao(x.status))}</small>`).join('')}</li>`).join('')}</ol></article>`;
      }).join('');
    });
    const pr = encodeURIComponent(A.r.paciente.prontuario), bd = $('#peDose'), bm = $('#peAltoCusto');   // ADR-716 e 717: somem quando não há o que mostrar
    await buscar('dose', `/dose-intensity/patient?prontuario=${pr}`, bd, (d) => {
      const l = d.tratamentos.filter((t) => t.dose_pct != null).slice(0, 3); if (!l.length) { bd.innerHTML = ''; return; }
      bd.innerHTML = `<article class="pe-cartao"><header><h4>Dose planejada e realizada</h4>${l[0].abaixo ? selo(`abaixo de ${d.regras.ALVO}%`, 'alerta') : ''}</header>${l.map((t) => `<p><b>${esc(t.protocolo.nome)}</b>: ${t.intensidade_pct == null ? `${t.dose_pct}% da dose` : `intensidade ${t.intensidade_pct}% (dose ${t.dose_pct}%${t.ciclos.length > 1 ? `, tempo ${t.tempo_pct}%` : ''})`}, ${t.ciclos.length} ciclo(s).</p>`).join('')}<p>${atalho('dosequimio', 'Abrir Dose planejada e realizada')}</p></article>`;
    });
    await buscar('altocusto', `/drug-access/patient?prontuario=${pr}`, bm, (d) => {
      if (!d.pedidos.length) { bm.innerHTML = ''; return; }
      bm.innerHTML = `<article class="pe-cartao"><header><h4>Medicamento de alto custo</h4>${d.pedidos.some((x) => x.alertas.some((y) => y.tipo === 'falta')) ? selo('pode faltar', 'alerta') : ''}</header>${d.pedidos.map((x) => `<p><b>${esc(x.medicamento)}</b> (${esc(x.via_nome)}, ${esc(x.situacao)}): saldo de ${esc(x.saldo)} ${esc(x.unidade_nome)}.${x.alertas.map((y) => ` ${esc(y.texto)}.`).join('')}</p>`).join('')}<p>${atalho('altocusto', 'Abrir Medicamento de alto custo')}</p></article>`;
    });
    const bp = $('#pePreparo');   // preparo para a cirurgia marcada (ADR-721)
    await buscar('preparo', `/surgery-prep/patient?prontuario=${pr}`, bp, (d) => {
      bp.innerHTML = d.cirurgias.map((c) => `<article class="pe-cartao"><header><h4>Preparo para cirurgia</h4>${c.pronto ? selo('pronto', 'ok') : selo(`falta(m) ${c.faltam.length}`, 'alerta')}<span class="sub">${esc(G.dataHoraAno(c.inicio))}</span></header><p><b>${esc(c.procedimento)}</b>${c.faltam.length ? `. Falta: ${esc(c.faltam.join(', '))}` : ''}</p><p>${atalho('preparocirurgia', 'Abrir Preparo para cirurgia')}</p></article>`).join('');
    });
    const bi = $('#peInternado');   // internado: visita do dia, metas e o que precisa de atenção (ADR-734)
    await buscar('internado', `/daily-rounds/patient?prontuario=${pr}`, bi, (d) => {
      const i = d.internado; if (!i) { bi.innerHTML = ''; return; } const al = i.pendencias.filter((x) => x.alerta), v = i.visitas[0];
      bi.innerHTML = `<article class="pe-cartao"><header><h4>Internado no leito ${esc(i.leito)}</h4>${al.length ? selo(`${al.length} a resolver`, 'alerta') : ''}</header>${al.length ? `<ul>${al.slice(0, 5).map((x) => `<li>${esc(x.grupo)}: ${esc(x.texto)}</li>`).join('')}</ul>` : ''}${v ? `<p><b>Visita de ${esc(v.dia.split('-').reverse().join('/'))}</b>: ${esc(v.resumo)}</p>` : '<p>Sem visita registrada nesta internação.</p>'}${i.metas.length ? `<p>Metas abertas: ${esc(i.metas.map((m) => m.meta).join('; '))}.</p>` : ''}<p>${atalho('visitadiaria', 'Abrir Visita diária')}</p></article>`;
    });
    const bh = $('#pePrehab');   // preparo físico e nutricional antes da cirurgia (ADR-738)
    await buscar('prehab', `/prehab/patient?prontuario=${pr}`, bh, (d) => {
      const x = d.plano; if (!x) { bh.innerHTML = ''; return; } const u = x.contatos[0], dia = (v) => esc(v.split('-').reverse().join('/'));
      bh.innerHTML = `<article class="pe-cartao"><header><h4>Preparo antes da cirurgia</h4>${x.encerramento ? selo('encerrado', 'ok') : x.alerta ? selo('precisa de atenção', 'alerta') : ''}</header><p><b>${esc(x.procedimento)}</b>, ${dia(x.cirurgia_em)}. ${esc(metasPreparo(x.metas))}.</p>${x.encerramento ? `<p>${esc(x.encerramento.desfecho)}${x.encerramento.ganho_m == null ? '' : `, caminhada de ${x.inicio.caminhada_m} para ${x.encerramento.caminhada_m} m`}.</p>` : `${x.avisos.length ? `<ul>${x.avisos.map((a) => `<li>${esc(a.texto)}</li>`).join('')}</ul>` : ''}${u ? `<p>Último contato em ${dia(u.data)}${u.adesao_pct == null ? '' : `: fez ${u.adesao_pct}% do plano`}.</p>` : '<p>Sem contato ainda.</p>'}`}<p>${atalho('prehabilitacao', 'Abrir o preparo')}</p></article>`;
    });
    const bo = $('#pePosOp');   // contato depois da cirurgia (ADR-731): some quando não há
    await buscar('posop', `/post-op/patient?prontuario=${pr}`, bo, (d) => {
      const c = d.contatos[0], ab = d.abertos.find((x) => x.situacao !== 'aguardar'), pend = d.contatos.find((x) => x.prazo && !x.conduta); if (!c && !ab) { bo.innerHTML = ''; return; }
      bo.innerHTML = `<article class="pe-cartao"><header><h4>Pós-operatório</h4>${pend ? selo('alarme sem conduta', 'alerta') : ab ? selo('contato a fazer', 'alerta') : ''}</header>${ab ? `<p><b>${esc(ab.marco_nome)}</b>: ligar até ${esc(G.dataHoraAno(ab.ligar_ate).slice(0, 10))}.</p>` : ''}${d.contatos.slice(0, 3).map((x) => `<p><b>${esc(G.dataHoraAno(x.em).slice(0, 10))}</b>, ${esc(x.procedimento)}: ${esc(x.resultado !== 'falou' ? 'sem conversa' : x.motivos.length ? x.motivos.join('; ') : 'sem queixas')}.${x.conduta ? ` ${esc(x.conduta.nota)}` : ''}</p>`).join('')}<p>${atalho('posoperatorio', 'Abrir Pós-operatório')}</p></article>`;
    });
  },
  async exames() {
    const bl = $('#peLer');   // resultados que nenhum médico leu (ADR-718): some quando não há
    try { await buscar('ler', `/result-reads/patient?prontuario=${encodeURIComponent(A.r.paciente.prontuario)}`, bl, (d) => {
      bl.innerHTML = d.pendentes.length ? `<article class="pe-cartao"><header><h4>Resultados sem leitura</h4>${d.pendentes.some((x) => x.atrasado) ? selo('fora do prazo', 'alerta') : ''}</header>${d.pendentes.map((x) => `<p><b>${esc(x.titulo)}</b>${x.medico ? ` (${esc(x.medico.nome)})` : ''}, pronto em ${esc(G.dataHoraAno(x.liberado))}.${x.resumo ? ` ${esc(x.resumo)}.` : ''}</p>`).join('')}<p>${atalho('resultadosler', 'Abrir Resultados sem leitura')}</p></article>` : '';
    }); } catch { bl.innerHTML = ''; }
    registros('exames', $('#peExLista'), 'Nenhum exame de patologia, laboratório ou biomarcador registrado.');
    const box = $('#peImagem'), dono = A;
    box.innerHTML = carregando;
    const { agendamentos } = await agendaDele();
    if (A !== dono) return;
    const l = agendamentos.filter((a) => a.tipo === 'exame' && !['cancelado', 'reagendado'].includes(a.status));
    box.innerHTML = l.length ? G.table([['Data', (a) => esc(G.dataHoraAno(a.inicio))], ['Exame', (a) => `${esc(a.servico)}<div class="sub">${esc(a.protocolo)}</div>`], ['Local', (a) => esc(a.sala ?? '—')], ['Situação', (a) => G.badge(a.status)]], l)
      : vazio('Nenhum exame de imagem ou procedimento diagnóstico agendado ou realizado.');
  },
  async estadiamento() {
    const box = $('#peRhc');
    await buscar('rhc', `/cancer-cases?busca=${encodeURIComponent(A.r.paciente.prontuario)}`, box, (d) => {
      const l = d.fichas ?? [];
      box.innerHTML = `${l.map((f) => {
        const t = f.tratamento, n = f.tnm, junta = (...x) => x.filter(Boolean).join(' ');
        return `<article class="pe-cartao"><header><h4>${esc(f.topografia)}${f.morfologia ? ` · ${esc(f.morfologia)}` : ''}</h4>${G.badge(f.situacao)}<span class="sub">${esc(f.codigo)}</span></header>
          <div class="pe-estadio"><b>${esc(f.grupo ? String(f.grupo).replaceAll('_', ' ') : '—')}</b><span>Estádio${n.edicao ? ` · TNM ${esc(n.edicao)}ª edição` : ''}</span></div>
          <dl class="pe-dl">${campo('Diagnóstico', dataBR(f.data_diagnostico))}${campo('TNM clínico', junta(n.ct, n.cn, n.cm))}${campo('TNM patológico', junta(n.pt, n.pn, n.pm))}
            ${campo('ECOG', f.ecog == null ? '' : String(f.ecog))}${campo('Lateralidade', f.lateralidade?.replaceAll('_', ' '))}${campo('Primeiro tratamento', [dataBR(t.data), t.tipos.join(', ')].filter(Boolean).join(' · '))}
            ${campo('Do diagnóstico ao tratamento', t.dias_do_diagnostico == null ? '' : `${t.dias_do_diagnostico} dia(s)`)}</dl>
          ${f.pendencias.falta.length ? `<p class="small">Falta preencher: ${esc(f.pendencias.falta.join(', '))}.</p>` : ''}</article>`;
      }).join('') || vazio('Nenhuma ficha de estadiamento (RHC) para este paciente.')}<p>${atalho('rhc', 'Abrir Estadiamento e RHC')}</p>`;
    });
  },
  async navegacao() {
    const box = $('#peNav');
    await buscar('nav', `/navigation/patient?prontuario=${encodeURIComponent(A.r.paciente.prontuario)}`, box, (d) => {
      const ETAPAS = [['suspeita', 'Suspeita'], ['diagnostico', 'Diagnóstico'], ['estadiamento', 'Estadiamento'], ['plano', 'Plano'], ['tratamento', 'Tratamento']];
      box.innerHTML = `${(d.casos ?? []).map((c) => `<article class="pe-cartao"><header><h4>${esc(c.localizacao)}</h4>${G.badge(c.situacao)}<span class="sub">${esc(c.codigo)} · ${esc(c.navegador?.nome ?? '')}</span></header>
        <ol class="pe-etapas" aria-label="Etapas">${ETAPAS.map(([k, t]) => { const dia = c.marcos[k]; return `<li class="${dia ? 'is-feito' : ''}"><b>${t}</b><small>${dia ? esc(dataBR(dia)) : 'pendente'}</small></li>`; }).join('')}</ol>
        ${(c.alertas ?? []).map((x) => `<div class="notice warn">${esc(x)}</div>`).join('')}</article>`).join('')
        || vazio('O paciente não está em navegação.')}<p>${atalho('navegacao', 'Abrir Navegação do paciente')}</p>`;
    });
  },
  async cuidados() {
    registros('cuidados', $('#peCuidLista'), 'Nenhum registro de nutrição, dor, feridas, vacinas ou outros cuidados.');
    const br = $('#peReab');   // reabilitação (ADR-725): o faturamento não vê
    if (G.getMe?.()?.papel === 'faturamento') br.innerHTML = '';
    else await buscar('reab', `/rehab/patient?prontuario=${encodeURIComponent(A.r.paciente.prontuario)}`, br, (d) => {
      const x = d.planos.filter((p) => p.situacao === 'ativo'); if (!x.length) { br.innerHTML = ''; return; }
      br.innerHTML = `<article class="pe-cartao"><header><h4>Reabilitação</h4>${x.some((p) => p.alertas.some((a) => a.grave)) ? selo('faltando às sessões', 'alerta') : ''}</header>${x.map((p) => `<p><b>${esc(p.area_nome)}</b>: ${esc(p.motivo)}. ${p.feitas} de ${p.previstas} sessões${p.ganho === null ? '' : `, média de ${esc(p.nota_inicial)} para ${esc(p.nota_atual)} em 10`}.${p.cuidados ? ` Cuidados: ${esc(p.cuidados)}.` : ''}</p>`).join('')}<p>${atalho('reabilitacao', 'Abrir Reabilitação')}</p></article>`;
    });
    const bs = $('#peSocial');   // serviço social (ADR-723): o faturamento não vê
    if (G.getMe?.()?.papel === 'faturamento') bs.innerHTML = '';
    else await buscar('social', `/social-work/patient?prontuario=${encodeURIComponent(A.r.paciente.prontuario)}`, bs, (d) => {
      const v = d.atendimentos[0], ps = d.pedidos.filter((x) => x.situacao !== 'encerrado'); if (!v && !ps.length) { bs.innerHTML = ''; return; }
      bs.innerHTML = `<article class="pe-cartao"><header><h4>Serviço social</h4>${ps.some((x) => x.alertas.some((y) => y.grave)) ? selo('prazo perto', 'alerta') : ''}</header>${v ? `<p>Último atendimento em ${esc(v.data.split('-').reverse().join('/'))}, com ${esc(v.assistente)}: ${esc(v.resumo)}</p>` : ''}${ps.map((x) => `<p><b>${esc(x.nome)}</b>: ${esc(x.situacao_nome.toLowerCase())}</p>`).join('')}<p>${atalho('servicosocial', 'Abrir Serviço social')}</p></article>`;
    });
    const box = $('#peQdv');   // qualidade de vida (ADR-711): some quando o hospital não tem o módulo ou não há resposta
    try {
      await buscar('qdv', `/quality-of-life/patient?prontuario=${encodeURIComponent(A.r.paciente.prontuario)}`, box, (d) => {
        const u = d.respostas[0]; if (!u) { box.innerHTML = ''; return; }
        box.innerHTML = `<article class="pe-cartao"><header><h4>Qualidade de vida</h4>${u.piora ? (u.revisao ? selo('piora revisada', 'ok') : selo('piorou', 'alerta')) : ''}<span class="sub">${esc(G.dataHoraAno(u.em).slice(0, 10))}${u.ciclo ? ` · ciclo ${esc(u.ciclo)}` : ''}</span></header>
          <p>Última resposta: <b>${esc(u.total)} de 100</b>${u.anterior == null ? '' : ` (antes, ${esc(u.anterior)})`}.${u.motivos.length ? ` ${esc(u.motivos.join('; '))}.` : ''}</p>
          ${d.series.length ? `<div class="fi-grafs">${d.series.map(G.grafico).join('')}</div>` : ''}<p>${atalho('qualidadevida', 'Abrir Qualidade de vida')}</p></article>`;
      });
    } catch { box.innerHTML = ''; }
    const cx = $('#peCuidador');   // sobrecarga de quem cuida (ADR-714): some quando não há avaliação
    try {
      await buscar('cdl', `/family-care/patient?prontuario=${encodeURIComponent(A.r.paciente.prontuario)}`, cx, (d) => {
        const u = d.avaliacoes[0]; if (!u) { cx.innerHTML = ''; return; }
        cx.innerHTML = `<article class="pe-cartao"><header><h4>Quem cuida</h4>${u.motivos.length ? (u.revisao ? selo('revisado', 'ok') : selo('a revisar', 'alerta')) : ''}<span class="sub">${esc(G.dataHoraAno(u.em).slice(0, 10))}</span></header>
          <p>${esc(u.cuidador.nome)} (${esc(u.cuidador.parentesco)}): sobrecarga ${esc(u.nivel)}, <b>${esc(u.total)} de 100</b>.${u.motivos.length ? ` ${esc(u.motivos.join('; '))}.` : ''}</p><p>${atalho('cuidador', 'Abrir Cuidador e luto')}</p></article>`;
      });
    } catch { cx.innerHTML = ''; }
  },
  async anexos() {
    const box = $('#peAnexos'), id = A.r.paciente.id;
    await buscar('anexos', `/patients/${id}/anexos`, box, ({ anexos }) => {
      if (!anexos.length) { box.innerHTML = `${vazio('Nenhum documento digitalizado.')}<p><button type="button" class="sm" data-pe-ficha>Anexar pela ficha do paciente</button></p>`; box.querySelector('[data-pe-ficha]').onclick = () => G.abrirFicha(id); return; }
      const cats = [...new Map(anexos.map((a) => [a.tipo_nome, anexos.filter((x) => x.tipo_nome === a.tipo_nome)])).entries()].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
      if (!cats.some(([k]) => k === A.sub.anexos)) A.sub.anexos = '';
      const l = A.sub.anexos ? cats.find(([k]) => k === A.sub.anexos)[1] : anexos;
      box.innerHTML = `<div class="pe-anexos"><div class="pe-cats" role="group" aria-label="Tipo do documento"><button type="button" data-pe-c="" aria-pressed="${!A.sub.anexos}">Todos <span class="pe-n">${anexos.length}</span></button>${
        cats.map(([k, x]) => `<button type="button" data-pe-c="${esc(k)}" aria-pressed="${A.sub.anexos === k}">${esc(k)} <span class="pe-n">${x.length}</span></button>`).join('')}</div>
        <div>${G.table([['Documento', (a) => `<b>${esc(a.titulo)}</b><div class="sub">${esc(a.tipo_nome)} · ${esc(a.nome_arquivo)}</div>`], ['Validade', (a) => (a.validade ? `${esc(dataBR(a.validade))}${a.vencido ? ' <span class="badge b-cancelado">vencido</span>' : ''}` : '—')],
          ['Anexado', (a) => `${esc(G.dataHoraAno(a.anexado_em))}<div class="sub">${esc(a.anexado_por)}</div>`], ['', (a) => `<button type="button" class="sm" data-pe-ver="${esc(a.id)}" aria-label="Abrir ${esc(a.titulo)}">Abrir</button>`]], l)}
        <p><button type="button" class="sm" data-pe-ficha>Anexar pela ficha do paciente</button></p></div></div>`;
      box.querySelector('[data-pe-ficha]').onclick = () => G.abrirFicha(id);
      box.querySelectorAll('[data-pe-c]').forEach((b) => b.onclick = () => { A.sub.anexos = b.dataset.peC; MONTAR.anexos(); });
      box.querySelectorAll('[data-pe-ver]').forEach((b) => b.onclick = G.run(async () => {
        const href = URL.createObjectURL(await G.apiBlob(`/patients/${id}/anexos/${b.dataset.peVer}`));
        if (!window.open(href, '_blank')) Object.assign(document.createElement('a'), { href, download: 'documento' }).click();
        setTimeout(() => URL.revokeObjectURL(href), 60_000);
      }));
    });
  },
  async acessos() {
    if (G.getMe()?.papel !== 'admin') return;
    const box = $('#peAcessos'), PAPEL = { recepcao: 'Recepção', farmacia: 'Farmácia', faturamento: 'Faturamento', admin: 'Administrador', suporte: 'Suporte' };
    await buscar('acessos', `/record-accesses?prontuario=${encodeURIComponent(A.r.paciente.prontuario)}`, box, (d) => {
      box.innerHTML = `<p class="small">${d.total} acesso(s)${d.fora_do_vinculo ? `, ${d.fora_do_vinculo} sem vínculo com o paciente` : ''}${d.total > d.acessos.length ? `. Aparecem os ${d.acessos.length} mais recentes` : ''}.</p>${
        d.acessos.length ? G.table([['Quando', (a) => esc(G.dataHoraAno(a.em))], ['Quem', (a) => `<b>${esc(a.pessoa)}</b><div class="sub">${esc(PAPEL[a.papel] ?? a.papel)}</div>`], ['O que abriu', (a) => esc(a.tela)],
          ['Vínculo', (a) => `${selo(a.vinculo_nome, a.vinculo === 'sem_vinculo' ? 'alerta' : a.vinculo === 'justificado' ? 'atencao' : 'ok')}${a.justificativa ? `<div class="sub">${esc(a.justificativa.motivo)}: ${esc(a.justificativa.descricao)}</div>` : ''}`]], d.acessos)
          : vazio('Nenhum acesso registrado.')}<p>${atalho('acessospep', 'Abrir Quem acessou o prontuário')}</p>`;
    });
  },
};

// ------------------------------------------------------------------ evoluções: filtros e impressão
function filtrarEvolucoes() {
  const t = norm($('#peEvTexto').value.trim()), tipo = $('#peEvTipo').value, prof = $('#peEvProf').value, arts = [...document.querySelectorAll('#ppEvolucoes .pp-ev')];
  arts.forEach((a) => { a.hidden = !!((t && !norm(a.textContent).includes(t)) || (tipo && a.dataset.tipo !== tipo) || (prof && a.dataset.prof !== prof)); });
  const vis = arts.filter((a) => !a.hidden).length;
  $('#peEvTotal').textContent = vis === arts.length ? `${arts.length} evolução(ões)` : `${vis} de ${arts.length} evoluções`;
  $('#peEvImprimir').disabled = !vis;
  $('#peEvVazio').hidden = !arts.length || vis > 0;
}
function opcoesEvolucoes() {
  const manter = (sel, primeira, l) => { const el = $(sel), v = el.value; el.innerHTML = `<option value="">${primeira}</option>${l.map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join('')}`; el.value = l.some(([k]) => k === v) ? v : ''; };
  const ev = A.r.evolucoes;
  manter('#peEvTipo', 'Todos os tipos', [...new Set(ev.map((e) => e.tipo))].map((k) => [k, G.tipoEvolucao(k)]));
  manter('#peEvProf', 'Todos os profissionais', [...new Set(ev.map((e) => e.profissional))].sort((a, b) => String(a).localeCompare(String(b), 'pt-BR')).map((n) => [n, n]));
}
function imprimirEvolucoes() {
  const p = A.r.paciente, al = A.r.alergias, vis = new Set([...document.querySelectorAll('#ppEvolucoes .pp-ev:not([hidden])')].map((a) => a.dataset.ev));
  const parte = (k, x) => (x ? `<p><b>${k}:</b> ${esc(x)}</p>` : '');
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Evoluções · ${esc(p.prontuario)}</title><style>
    body{font-family:Arial,sans-serif;margin:16px;color:#000;font-size:12px;line-height:1.4}h1{font-size:16px;margin:0}header{border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:10px}
    article{border:1px solid #999;border-radius:4px;padding:6px 10px;margin:0 0 8px;break-inside:avoid}h2{font-size:13px;margin:0 0 4px}p{margin:2px 0;white-space:pre-wrap}.dica{color:#444}@media print{.dica{display:none}body{margin:0}}</style></head><body>
    <header><h1>${esc(G.getMe()?.tenant ?? '')} · Evoluções do paciente</h1><p><b>${esc(p.nome_social || p.nome)}</b>${p.nome_social ? ` (nome civil: ${esc(p.nome)})` : ''} · ${esc(p.prontuario)} · nasc. ${esc(dataBR(p.nascimento))} · ${esc(p.convenio)}</p>
    <p>Alergias: ${al.situacao === 'com_alergias' ? esc(al.ativas.map((x) => x.substancia).join(', ')) : al.situacao === 'nega' ? 'nega alergias' : 'não verificadas'} · impresso em ${esc(G.dataHoraAno(new Date().toISOString()))}</p></header>
    <p class="dica">Imprima com Ctrl+P. Contém dados clínicos: guarde ou descarte com sigilo.</p>
    ${A.r.evolucoes.filter((e) => vis.has(e.id)).map((e) => `<article><h2>${esc(G.tipoEvolucao(e.tipo))} · ${esc(e.codigo)} · ${esc(G.dataHoraAno(e.assinado.em))} · ${esc(e.profissional)}</h2>${parte('S', e.subjetivo)}${parte('O', e.objetivo)}${parte('A', e.avaliacao)}${parte('P', e.plano)}${
      e.adendos.map((d) => `<p><b>Adendo ${esc(d.codigo)}</b>, ${esc(G.dataHoraAno(d.assinado.em))}, ${esc(d.profissional)}: ${esc(d.texto)}</p>`).join('')}<p>Assinado por ${esc(e.assinado.por)}</p></article>`).join('')}</body></html>`;
  const href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  if (!window.open(href, '_blank')) Object.assign(document.createElement('a'), { href, download: 'evolucoes.html' }).click();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

/** Resumo oncológico: o diagnóstico com o estádio e a etapa da navegação, junto dos cartões do resumo. */
function cartoesOnco() {
  const dx = doTipo(['diagnostico_cancer'])[0], nav = A.r.navegacao;
  const c = [];
  if (dx) c.push(['Diagnóstico oncológico', `<div>${esc(String(dx.titulo).replace(/^Diagnóstico de câncer · /, ''))}</div><button type="button" class="link" data-pe-vai="estadiamento">Ver estadiamento</button>`]);
  if (nav) c.push(['Navegação', `<div>Etapa: ${esc({ diagnostico: 'diagnóstico' }[nav.etapa] ?? nav.etapa)}</div>${nav.prazo ? `<div class="sub">prazo até ${esc(dataBR(nav.prazo.ate))}</div>` : ''}<button type="button" class="link" data-pe-vai="navegacao">Ver navegação</button>`]);
  $('#ppCab .pp-resumo')?.insertAdjacentHTML('beforeend', c.map(([t, x]) => `<div class="pp-rc"><h4>${t}</h4>${x}</div>`).join(''));
  document.querySelectorAll('#ppCab [data-pe-vai]').forEach((b) => b.onclick = () => abrirAba(b.dataset.peVai));
}

/** Chamado por ppAbrir com o resumo e a linha do tempo inteira do paciente. Reabrir o mesmo paciente mantém a aba. */
export function pepMostrar(r, tl) {
  const mesmo = A?.r.paciente.id === r.paciente.id;
  if (!mesmo && A?.foto) URL.revokeObjectURL(A.foto);
  A = { r, tl, aba: mesmo ? A.aba : 'resumo', sub: mesmo ? A.sub : {}, cache: {}, foto: mesmo ? A.foto : null };
  if (!mesmo) { $('#peEvTexto').value = ''; $('#peEvTipo').value = ''; $('#peEvProf').value = ''; }
  $('#ppCorpo').hidden = false;
  desenharFaixa(); cartoesOnco(); opcoesEvolucoes(); filtrarEvolucoes(); desenharAbas(); abrirAba(A.aba);
}
export function iniciarPep(g) {
  G = g;
  $('#peProximos').onclick = G.run(() => verAgenda(true));
  $('#peAnteriores').onclick = G.run(() => verAgenda(false));
  $('#peFicha').onclick = () => G.abrirFicha(A.r.paciente.id);
  $('#peEvTexto').oninput = filtrarEvolucoes; $('#peEvTipo').onchange = filtrarEvolucoes; $('#peEvProf').onchange = filtrarEvolucoes;
  $('#peEvImprimir').onclick = imprimirEvolucoes;
  // o cabeçalho das tabelas fixa logo abaixo da faixa do paciente
  if ('ResizeObserver' in window) new ResizeObserver(() => $('#ppCorpo').style.setProperty('--pe-alto', `${$('#ppFaixa').offsetHeight}px`)).observe($('#ppFaixa'));
}
