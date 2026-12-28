// Croft — gestão administrativa (ADR-420 a ADR-429): documentos regulatórios com validade e renovação,
// frota (saída, retorno, abastecimento e revisão) e ausências planejadas da equipe com limite por setor.
import { noPlano } from './menu.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const quando = (d) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const km = (n) => Number(n).toLocaleString('pt-BR');
const $ = (s, r = document) => r.querySelector(s);
const TIPO_DOC = { alvara_funcionamento: 'Alvará de funcionamento', licenca_sanitaria: 'Licença sanitária', avcb: 'AVCB (bombeiros)', cnes: 'CNES', licenca_ambiental: 'Licença ambiental', registro_conselho: 'Registro no conselho', outro: 'Outro' };
const TIPO_VEI = { ambulancia_basica: 'Ambulância básica', ambulancia_uti: 'Ambulância UTI', administrativo: 'Administrativo', outro: 'Outro' };
const TIPO_AUS = { ferias: 'Férias', folga: 'Folga', licenca: 'Licença', curso: 'Curso', outro: 'Outro' };

let G = null;
const erro = (e) => G.toast(e.message, true);
const admin = () => G.getMe()?.papel === 'admin';
const num = (v) => Number(String(v).replace(/\./g, '').replace(',', '.'));

// ------------------------------------------------------------------ resumo e contador (ADR-429)
async function resumo() {
  const r = await G.api('GET', '/admin-ops/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#gdResumo').innerHTML = chip(r.documentos_vencidos, 'documento(s) vencido(s)', 'alerta') + chip(r.documentos_a_vencer, 'a vencer', 'aviso')
    + chip(r.veiculos_em_uso, 'veículo(s) em uso') + chip(r.veiculos_irregulares, 'veículo(s) irregular(es)', 'alerta') + chip(r.revisoes_pendentes, 'revisão(ões) atrasada(s)', 'aviso')
    + chip(r.ausentes_hoje, 'ausente(s) hoje') + chip(r.ausencias_7_dias, 'ausência(s) nos próximos 7 dias');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="gestaoadm"]'); if (!nav) return;
  nav.querySelector('.gd-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont gd-cont tom-alerta" data-n="${n > 99 ? '99+' : n}" title="Documentos vencidos e veículos irregulares"></span>`);
}

// ------------------------------------------------------------------ documentos regulatórios (ADR-420 a ADR-422)
async function desenharDocumentos() {
  const { documentos } = await G.api('GET', '/admin-ops/documents');
  const rot = { vencido: 'vencido', a_vencer: 'a vencer', em_dia: 'em dia' };
  $('#gdDocs').innerHTML = documentos.length ? `<table><thead><tr><th>Documento</th><th>Número / órgão</th><th>Validade</th><th>Responsável</th><th></th></tr></thead><tbody>
    ${documentos.map((d) => `<tr class="gd-${d.situacao}${d.ativo ? '' : ' muted'}"><td><b>${esc(d.titulo)}</b><br><small class="muted">${TIPO_DOC[d.tipo]}</small></td>
      <td>${esc(d.numero ?? '—')}<br><small class="muted">${esc(d.orgao ?? '')}</small></td>
      <td>${dataBR(d.validade)} <span class="gd-sit ${d.situacao}">${rot[d.situacao]}${d.situacao === 'vencido' ? ` há ${-d.dias_restantes} d` : ` · ${d.dias_restantes} d`}</span></td>
      <td>${esc(d.responsavel)}</td>
      <td><div class="eq-acoes"><button type="button" class="sm" data-hist-doc="${d.id}">Histórico</button>${admin() && d.ativo ? `<button type="button" class="sm primary" data-renovar="${d.id}" data-validade="${d.validade}">Renovar</button>` : ''}
        ${admin() ? `<button type="button" class="sm" data-doc-ativo="${d.id}" data-v="${d.ativo ? 'nao' : 'sim'}">${d.ativo ? 'Arquivar' : 'Reativar'}</button>` : ''}</div></td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nenhum documento cadastrado.</p>';
}

// ------------------------------------------------------------------ frota (ADR-423 a ADR-426)
async function desenharFrota() {
  const { veiculos } = await G.api('GET', '/admin-ops/vehicles');
  $('#gdFrota').innerHTML = veiculos.length ? veiculos.map((v) => `<div class="gd-vei${v.irregular ? ' irregular' : ''}${v.ativo ? '' : ' muted'}">
      <header><b class="gd-placa">${esc(v.placa)}</b> <span>${esc(v.modelo)}</span> <small class="muted">${TIPO_VEI[v.tipo]} · ${km(v.km)} km${v.consumo_medio ? ` · ${String(v.consumo_medio).replace('.', ',')} km/L` : ''}</small>
        ${v.em_uso ? `<span class="gd-uso">em uso · ${esc(v.em_uso.motorista)} → ${esc(v.em_uso.destino)} desde ${quando(v.em_uso.desde)}</span>` : v.irregular ? '<span class="gd-sit vencido">bloqueado</span>' : '<span class="sp-ok">disponível</span>'}</header>
      ${v.alertas.length ? `<p class="small gd-alertas">${v.alertas.map(esc).join(' · ')}</p>` : ''}
      <div class="eq-acoes">${v.ativo ? (v.em_uso ? `<button type="button" class="sm primary" data-retorno="${v.id}" data-km="${v.km}">Registrar retorno</button>`
        : v.irregular ? '' : `<button type="button" class="sm primary" data-saida="${v.id}" data-km="${v.km}">Registrar saída</button>`) : ''}
        ${v.ativo ? `<button type="button" class="sm" data-abastecer="${v.id}">Abastecimento</button>` : ''}<button type="button" class="sm" data-hist-vei="${v.id}">Histórico</button>
        ${admin() && v.ativo ? `<button type="button" class="sm" data-revisao="${v.id}" data-km="${v.km}">Revisão feita</button>` : ''}
        ${admin() ? `<button type="button" class="sm" data-vei-ativo="${v.id}" data-v="${v.ativo ? 'nao' : 'sim'}">${v.ativo ? 'Desativar' : 'Reativar'}</button>` : ''}</div>
      <div class="gd-hist" data-hist-de="${v.id}" hidden></div></div>`).join('') : '<p class="muted estado-vazio">Nenhum veículo cadastrado.</p>';
}

// ------------------------------------------------------------------ ausências (ADR-427, ADR-428)
async function desenharAusencias() {
  const setor = $('#gdAusSetor').value.trim();
  const r = await G.api('GET', `/admin-ops/absences?de=${$('#gdAusDe').value}&ate=${$('#gdAusAte').value}${setor.length >= 2 ? `&setor=${encodeURIComponent(setor)}` : ''}`);
  $('#gdLimites').innerHTML = r.limites.length ? `Limite de ausentes por dia: ${r.limites.map((l) => `<b>${esc(l.setor)}</b> ${l.maximo}`).join(' · ')}` : 'Nenhum limite de ausentes definido.';
  $('#gdAusencias').innerHTML = r.ausencias.length ? `<table><thead><tr><th>Pessoa</th><th>Setor</th><th>Tipo</th><th>Período</th><th></th></tr></thead><tbody>
    ${r.ausencias.map((a) => `<tr${a.hoje ? ' class="gd-hoje"' : ''}><td>${esc(a.pessoa)}${a.hoje ? ' <small class="gd-sit a_vencer">hoje</small>' : ''}</td><td>${esc(a.setor)}</td>
      <td>${TIPO_AUS[a.tipo]}${a.acima_do_limite ? ' <small class="gd-sit vencido" title="Registrada pelo admin acima do limite do setor">acima do limite</small>' : ''}${a.obs ? `<br><small class="muted">${esc(a.obs)}</small>` : ''}</td>
      <td>${dataBR(a.de)} a ${dataBR(a.ate)}</td><td>${a.minha || admin() ? `<button type="button" class="sm" data-cancelar-aus="${a.id}">Cancelar</button>` : ''}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nenhuma ausência no período.</p>';
}

const atualizar = () => Promise.all([resumo(), desenharDocumentos(), desenharFrota(), desenharAusencias()]).catch(erro);
const enviar = (sel, fn) => $(sel).addEventListener('submit', async (ev) => { ev.preventDefault(); try { await fn(ev.target); ev.target.reset(); await atualizar(); } catch (e) { erro(e); } });
const opc = (v) => (String(v).trim() ? String(v).trim() : undefined);

async function historico(caixa, id) {
  if (!caixa.hidden) { caixa.hidden = true; return; }
  const { viagens, abastecimentos } = await G.api('GET', `/admin-ops/vehicles/${id}/history`);
  caixa.innerHTML = `<div class="eq-grade"><div><h4>Saídas</h4>${viagens.length ? `<ul class="sp-lista">${viagens.map((t) => `<li><span class="sp-quando">${quando(t.saida)}</span>
      ${esc(t.motorista)} → ${esc(t.destino)} <small class="muted">(${esc(t.finalidade)})</small> ${t.km_retorno !== null ? `<b>${km(t.km_retorno - t.km_saida)} km</b>` : '<i>em uso</i>'}</li>`).join('')}</ul>` : '<p class="muted small">Sem saídas.</p>'}</div>
    <div><h4>Abastecimentos</h4>${abastecimentos.length ? `<ul class="sp-lista">${abastecimentos.map((f) => `<li><span class="sp-quando">${quando(f.em)}</span>
      ${km(f.km)} km · ${String(f.litros).replace('.', ',')} L${f.valor ? ` · ${f.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Sem abastecimentos.</p>'}</div></div>`;
  caixa.hidden = false;
}

/** Carrega a aba "Gestão administrativa" (data-tab="gestaoadm"). */
export async function carregarGestaoAdm() {
  if (!G) return;
  const sec = $('#tab-gestaoadm');
  sec.querySelectorAll('[data-so-admin]').forEach((x) => { x.hidden = !admin(); });
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    const hoje = new Date(); $('#gdAusDe').value = hoje.toLocaleDateString('en-CA');
    $('#gdAusAte').value = new Date(hoje.getTime() + 30 * 86400000).toLocaleDateString('en-CA');
    enviar('#gdDocForm', (f) => G.api('POST', '/admin-ops/documents', { tipo: f.tipo.value, titulo: f.titulo.value, numero: opc(f.numero.value), orgao: opc(f.orgao.value),
      validade: f.validade.value, responsavel: f.responsavel.value, aviso_dias: Number(f.aviso.value || 60) }).then(() => G.toast('Documento cadastrado.')));
    enviar('#gdVeiForm', (f) => G.api('POST', '/admin-ops/vehicles', { placa: f.placa.value, modelo: f.modelo.value, tipo: f.tipo.value, km: num(f.km.value),
      licenciamento: f.licenciamento.value, seguro: f.seguro.value, revisao_a_cada_km: num(f.revisao.value || 10000) }).then(() => G.toast('Veículo cadastrado.')));
    enviar('#gdAusForm', async (f) => {
      const corpo = { pessoa: f.pessoa.value, setor: f.setor.value, tipo: f.tipo.value, de: f.de.value, ate: f.ate.value, obs: opc(f.obs.value) };
      try { await G.api('POST', '/admin-ops/absences', corpo); }
      catch (e) {
        if (!(admin() && /máximo/.test(e.message) && confirm(`${e.message}.\n\nRegistrar mesmo assim?`))) throw e;
        await G.api('POST', '/admin-ops/absences', { ...corpo, forcar: true });
      }
      G.toast('Ausência registrada.');
    });
    enviar('#gdLimForm', (f) => G.api('PUT', '/admin-ops/absence-limits', { setor: f.setor.value, maximo: Number(f.maximo.value) }).then(() => G.toast('Limite salvo.')));
    ['#gdAusDe', '#gdAusAte'].forEach((s) => { $(s).onchange = () => desenharAusencias().catch(erro); });
    let t = null; $('#gdAusSetor').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => desenharAusencias().catch(erro), 300); });
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.closest('form')) return;
      const d = b.dataset;
      try {
        if (d.renovar) {
          const v = prompt(`Nova validade (dd/mm/aaaa). Atual: ${dataBR(d.validade)}`); if (!v) return;
          const m = v.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/); if (!m) { G.toast('Use dd/mm/aaaa.', true); return; }
          const n = prompt('Número do novo documento (opcional):') ?? '';
          await G.api('POST', `/admin-ops/documents/${d.renovar}/renew`, { nova_validade: `${m[3]}-${m[2]}-${m[1]}`, numero: opc(n) }); G.toast('Renovação registrada.');
        } else if (d.histDoc) {
          const { renovacoes } = await G.api('GET', `/admin-ops/documents/${d.histDoc}/renewals`);
          alert(renovacoes.length ? renovacoes.map((r) => `${dataBR(r.de)} → ${dataBR(r.para)}${r.numero ? ` (nº ${r.numero})` : ''} · ${r.por}`).join('\n') : 'Nenhuma renovação registrada.'); return;
        } else if (d.docAtivo) await G.api('PATCH', `/admin-ops/documents/${d.docAtivo}`, { ativo: d.v === 'sim' });
        else if (d.veiAtivo) await G.api('PATCH', `/admin-ops/vehicles/${d.veiAtivo}`, { ativo: d.v === 'sim' });
        else if (d.saida) {
          const mot = prompt('Motorista:'); if (!mot) return; const dest = prompt('Destino:'); if (!dest) return; const fin = prompt('Finalidade (ex.: remoção, entrega de amostras):'); if (!fin) return;
          const k = prompt('km no painel:', d.km); if (!k) return;
          const r = await G.api('POST', `/admin-ops/vehicles/${d.saida}/checkout`, { motorista: mot, destino: dest, finalidade: fin, km: num(k) });
          G.toast(r.avisos.length ? `Saída registrada. Atenção: ${r.avisos.join('; ')}.` : 'Saída registrada.');
        } else if (d.retorno) { const k = prompt('km no painel, no retorno:', d.km); if (!k) return; const r = await G.api('POST', `/admin-ops/vehicles/${d.retorno}/checkin`, { km: num(k) }); G.toast(`Retorno registrado: ${km(r.rodados)} km rodados.`); }
        else if (d.abastecer) {
          const k = prompt('km no painel:'); if (!k) return; const l = prompt('Litros:'); if (!l) return; const v = prompt('Valor em R$ (opcional):') ?? '';
          const r = await G.api('POST', `/admin-ops/vehicles/${d.abastecer}/fuel`, { km: num(k), litros: num(l), ...(v.trim() ? { valor: num(v) } : {}) });
          G.toast(r.consumo ? `Abastecimento registrado: ${String(r.consumo).replace('.', ',')} km/L.` : 'Abastecimento registrado.');
        } else if (d.revisao) { const k = prompt('km da revisão:', d.km); if (!k) return; await G.api('POST', `/admin-ops/vehicles/${d.revisao}/service`, { km: num(k) }); G.toast('Revisão registrada.'); }
        else if (d.histVei) { await historico(sec.querySelector(`[data-hist-de="${d.histVei}"]`), d.histVei); return; }
        else if (d.cancelarAus) { if (!confirm('Cancelar esta ausência?')) return; await G.api('POST', `/admin-ops/absences/${d.cancelarAus}/cancel`, {}); }
        else return;
        await atualizar();
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarGestaoAdm({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('gestaoadm') && api('GET', '/admin-ops/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 600_000);
  const ir = () => document.querySelector('#tabs button[data-tab="gestaoadm"]')?.click();
  return [
    { id: 'frota', titulo: 'Frota: saída e retorno de veículo', sub: 'Ambulâncias e veículos administrativos', icone: 'casa', rodar: ir },
    { id: 'ausencia', titulo: 'Registrar férias ou folga', sub: 'Ausências planejadas da equipe', icone: 'agenda', rodar: () => { ir(); setTimeout(() => $('#gdAusForm [name=pessoa]')?.focus(), 400); } },
    { id: 'alvara', titulo: 'Documentos regulatórios', sub: 'Alvará, licença sanitária, AVCB, CNES', icone: 'documento', rodar: ir },
  ];
}
