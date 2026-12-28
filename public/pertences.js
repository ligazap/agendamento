// Croft — pertences do paciente, achados e perdidos e uniformes (ADR-460 a ADR-469).
import { noPlano } from './menu.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const quando = (t) => (t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const $ = (s, r = document) => r.querySelector(s);
const CAT = { documento: 'Documento', dinheiro: 'Dinheiro', joia: 'Joia', eletronico: 'Eletrônico', oculos: 'Óculos', chave: 'Chave', bolsa: 'Bolsa ou mochila', roupa: 'Roupa', medicamento: 'Medicamento', outro: 'Outro' };
const DEST = { doado: 'Doar', descartado: 'Descartar', entregue_autoridade: 'Entregar à autoridade' };
const SIT = { devolvido: 'devolvido', achados: 'foi para achados', doado: 'doado', descartado: 'descartado', entregue_autoridade: 'entregue à autoridade', baixado: 'baixado' };
const PECA = { jaleco: 'Jaleco', pijama_cirurgico: 'Pijama cirúrgico', calca: 'Calça', camisa: 'Camisa', avental: 'Avental', sapato: 'Sapato', touca: 'Touca' };
const RELACAO = ['paciente', 'acompanhante', 'responsavel_legal', 'familiar'];

let G = null;
const erro = (e) => G.toast(e.message, true);
const papel = () => G.getMe()?.papel;
const admin = () => papel() === 'admin';
const opera = () => ['admin', 'recepcao'].includes(papel());
let pacienteSel = null;

// ------------------------------------------------------------------ resumo e contador (ADR-469)
async function resumo() {
  const r = await G.api('GET', '/belongings/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#pvResumo').innerHTML = chip(r.pertences_guardados, 'pertence(s) guardado(s)') + chip(r.pertences_esquecidos, 'não retirado(s) há 30 dias', 'alerta')
    + chip(r.achados_guardados, 'achado(s) guardado(s)') + chip(r.achados_valiosos, 'de valor', 'aviso') + chip(r.achados_aguardando_destino, 'aguardando destino', 'alerta')
    + chip(r.pecas_em_uso, `peça(s) de uniforme com ${r.pessoas_com_uniforme} pessoa(s)`) + chip(r.entregas_para_trocar, 'entrega(s) com mais de 1 ano', 'aviso');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="pertences"]'); if (!nav) return;
  nav.querySelector('.pv-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont pv-cont tom-alerta" data-n="${n > 99 ? '99+' : n}" title="Pertences não retirados e achados aguardando destino"></span>`);
}

// ------------------------------------------------------------------ pertences (ADR-460 a ADR-462)
const itensTexto = (itens) => itens.map((i) => `${i.qtd > 1 ? i.qtd + '× ' : ''}${esc(i.descricao)}`).join(', ');
function lerItens(txt) {
  return txt.split(/\n|;/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = l.match(/^(\d{1,2})\s*[x×]?\s+(.+)$/i); return m ? { qtd: Number(m[1]), descricao: m[2].trim() } : { qtd: 1, descricao: l };
  });
}
async function buscarPaciente(termo) {
  const box = $('#pvPacLista');
  if (termo.trim().length < 2) { box.innerHTML = ''; return; }
  const { pacientes } = await G.api('GET', `/patients?busca=${encodeURIComponent(termo.trim())}`);
  box.innerHTML = pacientes.slice(0, 6).map((p) => `<button type="button" class="sm" data-pac="${p.id}" data-nome="${esc(p.nome)}" data-pront="${esc(p.prontuario)}">${esc(p.nome)} · ${esc(p.prontuario)}</button>`).join('')
    || '<small class="muted">Nenhum paciente.</small>';
}
function escolherPaciente(p) {
  pacienteSel = p; $('#pvPacEscolhido').innerHTML = p ? `Paciente: <b>${esc(p.nome)}</b> · prontuário ${esc(p.prontuario)} <button type="button" class="link small" data-pac-limpar>trocar</button>` : '';
  $('#pvPacBusca').hidden = !!p; $('#pvPacLista').innerHTML = '';
}
async function desenharPertences() {
  const busca = $('#pvPerBusca').value.trim();
  const { pertences } = await G.api('GET', `/belongings/patient?situacao=${$('#pvPerSit').value}${busca.length >= 2 ? `&busca=${encodeURIComponent(busca)}` : ''}`);
  $('#pvPertences').innerHTML = pertences.length ? `<table><thead><tr><th>Registro</th><th>Paciente</th><th>Itens</th><th>Guardado</th><th></th></tr></thead><tbody>
    ${pertences.map((g) => `<tr class="${g.esquecido ? 'pv-esquecido' : ''}"><td><b>${esc(g.codigo)}</b><br><small class="muted">lacre ${esc(g.lacre)}</small></td>
      <td>${esc(g.paciente)}<br><small class="muted">${esc(g.prontuario)}</small></td>
      <td class="small">${itensTexto(g.itens)}${g.valores ? `<div class="pv-valor">🔒 cofre: ${esc(g.valores)} <small class="muted">(testemunha ${esc(g.testemunha)})</small></div>` : ''}</td>
      <td class="small">${quando(g.recebido_em)}<br><small class="muted">${esc(g.local)}${g.situacao === 'guardado' ? ` · ${g.dias} dia(s)` : ''}</small>${g.esquecido ? '<br><span class="gd-sit vencido">não retirado</span>' : ''}</td>
      <td>${g.situacao === 'guardado' ? `<div class="eq-acoes"><button type="button" class="sm primary" data-dev-per="${g.id}" data-valores="${g.valores ? 1 : ''}" data-cod="${esc(g.codigo)}">Devolver</button>
          ${opera() && g.esquecido ? `<button type="button" class="sm" data-achados="${g.id}" data-valores="${g.valores ? 1 : ''}">Enviar a achados</button>` : ''}</div>`
        : `<small>${SIT[g.situacao]}${g.entregue_a ? ` a ${esc(g.entregue_a)} (${esc(g.relacao).replace('_', ' ')})` : ''}<br><span class="muted">${quando(g.encerrado_em)}</span>${g.divergencia ? `<br><span class="rt-falha">divergência: ${esc(g.divergencia)}</span>` : ''}</small>`}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nenhum pertence guardado.</p>';
}

// ------------------------------------------------------------------ achados e perdidos (ADR-463 a ADR-465)
async function desenharAchados() {
  const busca = $('#pvAchBusca').value.trim(); const cat = $('#pvAchCat').value;
  const { achados } = await G.api('GET', `/belongings/lost-found?situacao=${$('#pvAchSit').value}${cat ? `&categoria=${cat}` : ''}${busca.length >= 2 ? `&busca=${encodeURIComponent(busca)}` : ''}`);
  $('#pvAchados').innerHTML = achados.length ? `<table><thead><tr><th>Achado</th><th>Descrição</th><th>Onde e quando</th><th></th></tr></thead><tbody>
    ${achados.map((a) => `<tr><td><b>${esc(a.codigo)}</b><br><span class="pv-cat${a.valioso ? ' valioso' : ''}">${CAT[a.categoria]}</span></td>
      <td class="small">${esc(a.descricao)}${a.de_pertence ? '<br><small class="muted">pertence não retirado</small>' : ''}</td>
      <td class="small">${esc(a.local_achado)} · ${dataBR(a.achado_em)}<br><small class="muted">achado por ${esc(a.achado_por)} · guardado em ${esc(a.guardado_em)}${a.situacao === 'guardado' ? ` · ${a.dias} dia(s)` : ''}</small></td>
      <td>${a.situacao === 'guardado' ? `<div class="eq-acoes"><button type="button" class="sm primary" data-dev-ach="${a.id}">Devolver ao dono</button>
          ${admin() ? a.destinos.map((d) => `<button type="button" class="sm" data-destino="${d}" data-ach="${a.id}">${DEST[d]}</button>`).join('') : ''}</div>`
        : `<small>${SIT[a.situacao]}${a.entregue_a ? ` a ${esc(a.entregue_a)}` : ''}<br><span class="muted">${quando(a.encerrado_em)}</span>${a.obs ? `<br>${esc(a.obs)}` : ''}</small>`}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nenhum achado.</p>';
}

// ------------------------------------------------------------------ uniformes (ADR-466 a ADR-468)
async function desenharUniformes() {
  const busca = $('#pvUniBusca').value.trim();
  const { pessoas } = await G.api('GET', `/belongings/uniforms${busca.length >= 2 ? `?busca=${encodeURIComponent(busca)}` : ''}`);
  $('#pvUniformes').innerHTML = pessoas.length ? pessoas.map((p) => `<div class="pv-pessoa"><header><b>${esc(p.pessoa)}</b> <small class="muted">${esc(p.setor)} · ${p.pecas} peça(s)</small>
      <button type="button" class="link small" data-ficha="${esc(p.pessoa)}">ficha</button></header>
      <ul>${p.itens.map((i) => `<li>${i.quantidade}× ${PECA[i.peca]} ${esc(i.tamanho)} <small class="muted">desde ${dataBR(i.entregue_em)}</small>${i.trocar ? ' <span class="gd-sit a_vencer">trocar</span>' : ''}
        ${opera() ? `<span class="eq-acoes"><button type="button" class="sm" data-uni-dev="${i.id}">Devolução</button><button type="button" class="sm" data-uni-baixa="${i.id}">Baixa</button></span>` : ''}</li>`).join('')}</ul></div>`).join('')
    : '<p class="muted estado-vazio">Nenhum uniforme em uso.</p>';
}

const atualizar = () => Promise.all([resumo(), desenharPertences(), desenharAchados(), desenharUniformes()]).catch(erro);
const enviar = (sel, fn) => $(sel).addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try { await fn(ev.target); ev.target.reset(); ev.target.querySelectorAll('[data-padrao]').forEach((x) => { x.value = x.dataset.padrao; }); await atualizar(); } catch (e) { erro(e); }
});
const opc = (v) => (String(v ?? '').trim() ? String(v).trim() : undefined);
const debounce = (fn) => { let t = null; return () => { clearTimeout(t); t = setTimeout(() => fn().catch(erro), 300); }; };

/** Carrega a aba "Pertences, achados e uniformes" (data-tab="pertences"). */
export async function carregarPertences() {
  if (!G) return;
  const sec = $('#tab-pertences');
  sec.querySelectorAll('[data-so-opera]').forEach((x) => { x.hidden = !opera(); });
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    const hoje = new Date().toLocaleDateString('en-CA');
    $('#pvAchForm [name=achado_em]').dataset.padrao = $('#pvAchForm [name=achado_em]').value = hoje; $('#pvAchForm [name=achado_em]').max = hoje;
    $('#pvPacBusca').addEventListener('input', debounce(() => buscarPaciente($('#pvPacBusca').value)));
    $('#pvPerForm [name=valores]').addEventListener('input', (ev) => { $('#pvPerForm [name=testemunha]').required = !!ev.target.value.trim(); });
    enviar('#pvPerForm', async (f) => {
      if (!pacienteSel) throw new Error('Escolha o paciente.');
      const r = await G.api('POST', '/belongings/patient', { paciente_id: pacienteSel.id, lacre: f.lacre.value, local: f.local.value, itens: lerItens(f.itens.value),
        valores: opc(f.valores.value), testemunha: opc(f.testemunha.value) });
      G.toast(`Pertences guardados: ${r.codigo}. Anote o código no saco.`); escolherPaciente(null);
    });
    enviar('#pvAchForm', (f) => G.api('POST', '/belongings/lost-found', { categoria: f.categoria.value, descricao: f.descricao.value, local_achado: f.local_achado.value,
      achado_em: f.achado_em.value, achado_por: f.achado_por.value, guardado_em: f.guardado_em.value }).then((r) => G.toast(`Achado registrado: ${r.codigo}. Etiquete o objeto.`)));
    enviar('#pvUniForm', (f) => G.api('POST', '/belongings/uniforms', { pessoa: f.pessoa.value, setor: f.setor.value, peca: f.peca.value, tamanho: f.tamanho.value, quantidade: Number(f.quantidade.value) })
      .then(() => G.toast('Entrega registrada.')));
    $('#pvPerSit').onchange = () => desenharPertences().catch(erro); $('#pvAchSit').onchange = $('#pvAchCat').onchange = () => desenharAchados().catch(erro);
    $('#pvPerBusca').addEventListener('input', debounce(desenharPertences)); $('#pvAchBusca').addEventListener('input', debounce(desenharAchados));
    $('#pvUniBusca').addEventListener('input', debounce(desenharUniformes));
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.type === 'submit') return;
      const d = b.dataset;
      try {
        if (d.pac) { escolherPaciente({ id: d.pac, nome: d.nome, prontuario: d.pront }); return; }
        if (d.pacLimpar !== undefined) { escolherPaciente(null); $('#pvPacBusca').focus(); return; }
        if (b.closest('form')) return;
        if (d.devPer) {
          const quem = prompt(`Devolução de ${d.cod}.\nNome de quem recebe:`); if (!quem) return;
          const rel = prompt(`Relação com o paciente:\n1 paciente · 2 acompanhante · 3 responsável legal · 4 familiar${d.valores ? '\n(há valores no cofre: só 1 ou 3)' : ''}`, '1');
          const relacao = RELACAO[Number(rel) - 1]; if (!relacao) return;
          const doc = prompt('4 últimos caracteres do documento de quem recebe:'); if (!doc) return;
          if (!confirm('Os itens foram conferidos com quem recebe, um a um?')) return;
          const div = (prompt('Alguma divergência? Descreva o que faltou ou mudou (deixe vazio se está tudo certo)') ?? '').trim();
          if (div && div.length < 5) { G.toast('Descreva a divergência com ao menos 5 caracteres.', true); return; }
          await G.api('POST', `/belongings/patient/${d.devPer}/return`, { entregue_a: quem, relacao, doc_final: doc, conferido: true, divergencia: opc(div) });
          G.toast('Pertences devolvidos.');
        } else if (d.achados) {
          const cats = d.valores ? ['documento', 'dinheiro', 'joia', 'eletronico'] : ['bolsa', 'roupa', 'outro'];
          const c = prompt(`Categoria do achado:\n${cats.map((x, i) => `${i + 1} ${CAT[x]}`).join(' · ')}`, '1'); const categoria = cats[Number(c) - 1]; if (!categoria) return;
          const r = await G.api('POST', `/belongings/patient/${d.achados}/to-lost-found`, { categoria }); G.toast(`Enviado a achados e perdidos: ${r.achado.codigo}.`);
        } else if (d.devAch) {
          const dono = prompt('Como o dono descreve o objeto (cor, marca, conteúdo)?'); if (!dono) return;
          const quem = prompt('Nome de quem recebe:'); if (!quem) return;
          const doc = prompt('4 últimos caracteres do documento:'); if (!doc) return;
          await G.api('POST', `/belongings/lost-found/${d.devAch}/return`, { entregue_a: quem, doc_final: doc, descricao_dono: dono }); G.toast('Achado devolvido.');
        } else if (d.destino) {
          const obs = prompt(`${DEST[d.destino]}: para onde ou para quem (instituição, delegacia, correios, farmácia)?`); if (!obs) return;
          await G.api('POST', `/belongings/lost-found/${d.ach}/destination`, { destino: d.destino, obs });
        } else if (d.uniDev) { if (!confirm('Registrar a devolução destas peças?')) return; await G.api('POST', `/belongings/uniforms/${d.uniDev}/close`, { acao: 'devolver' }); }
        else if (d.uniBaixa) {
          const ms = ['perda', 'dano', 'desgaste', 'contaminacao']; const m = prompt('Motivo da baixa:\n1 perda · 2 dano · 3 desgaste · 4 contaminação', '3'); const motivo = ms[Number(m) - 1]; if (!motivo) return;
          await G.api('POST', `/belongings/uniforms/${d.uniBaixa}/close`, { acao: 'baixar', motivo, obs: opc(prompt('Observação (opcional):') ?? '') });
        } else if (d.ficha) {
          const f = await G.api('GET', `/belongings/uniforms/person?pessoa=${encodeURIComponent(d.ficha)}`);
          alert(`${f.pessoa}\n${f.pode_desligar ? 'Sem peças pendentes: pode ser desligado(a).' : `${f.pecas_pendentes} peça(s) pendente(s) para o desligamento.`}\n\n`
            + f.historico.map((h) => `${dataBR(h.entregue_em)} · ${h.quantidade}× ${PECA[h.peca]} ${h.tamanho} · ${h.situacao === 'em_uso' ? 'em uso' : SIT[h.situacao] ?? h.situacao}${h.motivo ? ` (${h.motivo})` : ''}`).join('\n'));
          return;
        } else return;
        await atualizar();
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarPertences({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('pertences') && api('GET', '/belongings/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 900_000);
  const ir = (foco) => { document.querySelector('#tabs button[data-tab="pertences"]')?.click(); if (foco) setTimeout(() => $(foco)?.focus(), 400); };
  return [
    { id: 'pertences', titulo: 'Guardar pertences do paciente', icone: 'pessoa', rodar: () => ir('#pvPacBusca') },
    { id: 'achado', titulo: 'Registrar achado (achados e perdidos)', icone: 'chave', rodar: () => ir('#pvAchForm [name=descricao]') },
    { id: 'uniforme', titulo: 'Entregar uniforme', icone: 'pessoa', rodar: () => ir('#pvUniForm [name=pessoa]') },
  ];
}
