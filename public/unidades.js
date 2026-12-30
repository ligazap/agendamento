// Croft — unidades da mesma conta (ADR-727): seletor no topo, cadastro, salas e leitos de cada uma e quem acessa.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s), todos = (s) => [...document.querySelectorAll(s)];
let G = null, D = null, aberta = null;
const PAPEL = { recepcao: 'Recepção', farmacia: 'Farmácia', faturamento: 'Faturamento', admin: 'Administrador', suporte: 'Suporte' };
const chave = (me) => `lsUnidade:${me.tenant_id}:${me.email ?? me.nome}`;
const guardar = (me, id) => { try { if (id) localStorage.setItem(chave(me), id); else localStorage.removeItem(chave(me)); } catch { /* sem armazenamento: vale só até recarregar */ } };

/** Unidade guardada para esta pessoa, se ela ainda pode vê-la. Chamada no início, antes de carregar as telas. */
export function unidadeGuardada(me) { let v = null; try { v = localStorage.getItem(chave(me)); } catch { /* idem */ } return (me.unidades ?? []).length > 1 && me.unidades.some((u) => u.id === v) ? v : null; }
/** Seletor do topo: só aparece para quem pode ver mais de uma unidade. A troca recarrega a tela, para nada ficar com os dados da anterior. */
export function montarSeletor(me, atual) {
  const us = me.unidades ?? [], cx = $('#unTopo'); cx.hidden = us.length < 2; if (us.length < 2) return;
  const s = $('#unSeletor'); s.innerHTML = `<option value="">Todas as unidades</option>${us.map((u) => `<option value="${u.id}">${esc(u.nome)}</option>`).join('')}`; s.value = atual ?? '';
  s.onchange = () => { guardar(me, s.value); location.reload(); };
}

/** Campo "Unidade" para um formulário que grava em uma delas (estoque, compra, caixa): só quando a pessoa vê mais de uma e não escolheu no topo (ADR-729). */
export function campoUnidade(me, atual, label = 'Unidade') { const us = me?.unidades ?? []; return us.length > 1 && !atual ? [{ name: 'unidade_id', label, options: us.map((u) => [u.id, u.nome]) }] : []; }

export async function carregarUnidades() { D = await G.api('GET', '/branches'); desenhar(); if (aberta) await estrutura(aberta, false); }
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
function desenhar() {
  const cheio = D.ativas >= D.limite;
  $('#unResumo').innerHTML = `<div><b>${D.ativas} de ${D.limite}</b><span>unidades do contrato em uso</span></div><div><b>${D.unidades.reduce((n, u) => n + u.atendimentos_hoje, 0)}</b><span>atendimentos hoje, em todas</span></div>`;
  $('#unNova').disabled = cheio; $('#unComparar').hidden = D.ativas < 2; $('#unLimite').hidden = !cheio;
  $('#unLimite').textContent = `O contrato inclui ${plural(D.limite, 'unidade ativa', 'unidades ativas')}. Para incluir outra, fale com o suporte do Croft.`;
  $('#unLista').innerHTML = D.unidades.map((u) => `<article class="card un-card"><div class="rng-topo"><h3>${esc(u.nome)}</h3><span class="badge">${esc(u.sigla)}</span>${u.principal ? '<span class="badge b-confirmado">principal</span>' : ''}${u.ativa ? '' : '<span class="badge b-cancelado">desativada</span>'}</div>
    <p>${plural(u.salas, 'sala', 'salas')}, ${plural(u.leitos, 'leito', 'leitos')}, ${plural(u.atendimentos_hoje, 'atendimento hoje', 'atendimentos hoje')}</p>
    <p class="small muted">${[u.endereco, u.telefone, u.horario, u.cnpj && `CNPJ ${u.cnpj}`, u.cnes && `CNES ${u.cnes}`].filter(Boolean).map(esc).join(' · ') || 'Sem endereço e telefone cadastrados'}</p>
    <div class="un-acoes"><button type="button" class="sm" data-un-editar="${u.id}" aria-label="Editar ${esc(u.nome)}">Editar</button><button type="button" class="sm" data-un-salas="${u.id}" aria-label="Salas e leitos de ${esc(u.nome)}">Salas e leitos</button>${u.principal ? '' : `<button type="button" class="sm" data-un-ativa="${u.id}" aria-label="${u.ativa ? 'Desativar' : 'Reativar'} ${esc(u.nome)}">${u.ativa ? 'Desativar' : 'Reativar'}</button>`}</div></article>`).join('');
  const nome = (id) => D.unidades.find((u) => u.id === id)?.nome ?? '';
  $('#unPessoas').innerHTML = D.pessoas?.length ? `<ul class="pcr-itens">${D.pessoas.map((p) => { const adm = ['admin', 'suporte'].includes(p.papel);
    return `<li class="pcr-item"><div><b>${esc(p.nome)}</b><div class="sub">${esc(PAPEL[p.papel] ?? p.papel)} · ${adm || !p.unidades.length ? 'todas as unidades' : p.unidades.map(nome).filter(Boolean).sort((a, b) => a.localeCompare(b, 'pt-BR')).map(esc).join(', ')}</div></div>${adm ? '' : `<button type="button" class="sm" data-un-acesso="${p.id}" aria-label="Escolher unidades de ${esc(p.nome)}">Escolher unidades</button>`}</li>`; }).join('')}</ul>` : '<p class="muted estado-vazio">Nenhum usuário cadastrado.</p>';
  todos('[data-un-editar]').forEach((b) => { b.onclick = G.run(() => editar(b.dataset.unEditar)); });
  todos('[data-un-salas]').forEach((b) => { b.onclick = G.run(() => estrutura(b.dataset.unSalas, true)); });
  todos('[data-un-ativa]').forEach((b) => { b.onclick = G.run(() => ativar(b.dataset.unAtiva)); });
  todos('[data-un-acesso]').forEach((b) => { b.onclick = G.run(() => acesso(b.dataset.unAcesso)); });
}
const campos = (u = {}) => [{ name: 'nome', label: 'Nome da unidade', required: true, value: u.nome }, { name: 'sigla', label: 'Sigla (2 a 8 letras ou números, ex.: NORTE)', required: true, value: u.sigla }, { name: 'endereco', label: 'Endereço completo (vai nas mensagens ao paciente)', value: u.endereco },
  { name: 'telefone', label: 'Telefone', value: u.telefone }, { name: 'horario', label: 'Horário de funcionamento', value: u.horario }, { name: 'cnpj', label: 'CNPJ, se for diferente do principal', value: u.cnpj }, { name: 'cnes', label: 'CNES', value: u.cnes }];
async function nova() {
  const f = await G.ask('Nova unidade', '<p class="small">Pacientes, prontuários, equipe e convênios já valem para a unidade nova. Copie as salas de outra para começar mais rápido.</p>', [...campos(),
    { name: 'copiar_de', label: 'Copiar salas, equipamentos e poltronas de', options: [['', 'Nenhuma, começar vazia'], ...D.unidades.filter((u) => u.ativa).map((u) => [u.id, u.nome])] }, { name: 'leitos', label: 'Copiar também os leitos', options: [['nao', 'Não'], ['sim', 'Sim']] }]);
  if (!f) return; const { copiar_de, leitos, ...r } = f, x = await G.api('POST', '/branches', { ...r, copiar_de: copiar_de || null, copiar_leitos: leitos === 'sim' });
  G.toast(x.copiado ? `Unidade criada com ${plural(x.copiado.salas, 'sala', 'salas')}. Falta montar a grade de horários.` : 'Unidade criada. Cadastre as salas dela.');
  aberta = x.id; await carregarUnidades(); await G.atualizarSessao();
}
async function editar(id) {
  const u = D.unidades.find((x) => x.id === id), f = await G.ask(`Editar ${u.nome}`, '', campos(u)); if (!f) return;
  await G.api('PATCH', `/branches/${id}`, f); G.toast('Unidade atualizada'); await carregarUnidades(); await G.atualizarSessao();
}
async function ativar(id) {
  const u = D.unidades.find((x) => x.id === id);
  if (u.ativa && !await G.ask(`Desativar ${u.nome}?`, '<p>Ela deixa de aparecer na agenda, no portal e no WhatsApp. O histórico dos pacientes continua. Você pode reativar depois.</p>')) return;
  await G.api('PATCH', `/branches/${id}`, { ativa: !u.ativa }); G.toast(u.ativa ? 'Unidade desativada' : 'Unidade reativada'); await carregarUnidades(); await G.atualizarSessao();
}
async function acesso(id) {
  const p = D.pessoas.find((x) => x.id === id), f = await G.ask(`Unidades de ${p.nome}`, '<p class="small">Sem marcar nenhuma, a pessoa acessa todas. Ela só vê a agenda e só marca, muda e cancela nas unidades marcadas. O prontuário do paciente é único, e cada abertura fica registrada.</p>',
    [{ name: 'unidades', label: 'Unidades', type: 'checks', options: D.unidades.filter((u) => u.ativa).map((u) => [u.id, u.nome]), value: p.unidades }]);
  if (!f) return; D = await G.api('PUT', `/users/${id}/branches`, { unidades: f.unidades }); desenhar(); G.toast('Acesso atualizado');
}

// ------------------------------------------------------------------ salas e leitos
let E = null;
const linha = (tipo, x, texto) => `<li class="pcr-item"><div><b>${esc(x.nome)}</b> ${x.ativo ? '' : '<span class="badge b-cancelado">desativado</span>'}<div class="sub">${texto}</div></div><div class="un-acoes"><button type="button" class="sm" data-un-nome="${tipo}:${x.id}" aria-label="Renomear ${esc(x.nome)}">Renomear</button><button type="button" class="sm" data-un-item="${tipo}:${x.id}" aria-label="${x.ativo ? 'Desativar' : 'Reativar'} ${esc(x.nome)}">${x.ativo ? 'Desativar' : 'Reativar'}</button></div></li>`;
async function estrutura(id, focar) {
  E = await G.api('GET', `/branches/${id}/structure`); aberta = id; pintar();
  if (focar) { $('#unEstrutura h3').focus({ preventScroll: true }); $('#unEstrutura').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
function pintar() {
  const u = E.unidade, ativas = E.salas.filter((s) => s.ativo), bt = (t, r) => `<button type="button" class="sm" data-un-novo="${t}"${(t === 'equipamento' || t === 'poltrona') && !ativas.length ? ' disabled' : ''}>${r}</button>`;
  $('#unEstrutura').innerHTML = `<article class="card un-card"><div class="rng-topo"><h3 tabindex="-1">Salas e leitos: ${esc(u.nome)}</h3><button type="button" class="sm" id="unFechar">Fechar</button></div>
    ${u.ativa ? `<div class="un-acoes">${bt('sala', 'Incluir sala')}${bt('equipamento', 'Incluir equipamento')}${bt('poltrona', 'Incluir poltrona')}${bt('leito', 'Incluir leito')}</div>` : ''}
    <h4>Salas</h4>${E.salas.length ? `<ul class="pcr-itens">${E.salas.map((s) => linha('sala', s, [D.tipos_sala[s.tipo], s.andar && (/\d/.test(s.andar) ? `${s.andar} andar` : s.andar)].filter(Boolean).map(esc).join(' · ')) + s.equipamentos.map((e) => linha('equipamento', e, `Equipamento (${esc(e.modalidade)}) em ${esc(s.nome)}`)).join('') + s.poltronas.map((c) => linha('poltrona', c, `${c.tipo === 'leito' ? 'Leito de infusão' : 'Poltrona'} em ${esc(s.nome)}`)).join('')).join('')}</ul>` : '<p class="muted estado-vazio">Nenhuma sala. Inclua a primeira para montar a grade de horários.</p>'}
    <h4>Leitos de internação</h4>${E.leitos.length ? `<ul class="pcr-itens">${E.leitos.map((l) => linha('leito', l, [D.tipos_leito[l.tipo], l.ala].filter(Boolean).map(esc).join(' · '))).join('')}</ul>` : '<p class="muted small">Nenhum leito.</p>'}</article>`;
  $('#unFechar').onclick = () => { aberta = E = null; $('#unEstrutura').innerHTML = ''; };
  todos('[data-un-novo]').forEach((b) => { b.onclick = G.run(() => incluir(b.dataset.unNovo)); });
  const achar = (v) => { const [tipo, id] = v.split(':'); return { tipo, x: [...E.salas, ...E.leitos, ...E.salas.flatMap((s) => [...s.equipamentos, ...s.poltronas])].find((i) => i.id === id) }; };
  const mudar = async (tipo, id, corpo, msg) => { E = await G.api('PATCH', `/branches/${E.unidade.id}/structure/${id}`, { tipo_item: tipo, ...corpo }); pintar(); G.toast(msg); D = await G.api('GET', '/branches'); desenhar(); };
  todos('[data-un-item]').forEach((b) => { b.onclick = G.run(async () => { const { tipo, x } = achar(b.dataset.unItem);
    if (x.ativo && !await G.ask(`Desativar ${x.nome}?`, '<p>Deixa de receber agendamentos. O histórico continua.</p>')) return; await mudar(tipo, x.id, { ativo: !x.ativo }, x.ativo ? 'Desativado' : 'Reativado'); }); });
  todos('[data-un-nome]').forEach((b) => { b.onclick = G.run(async () => { const { tipo, x } = achar(b.dataset.unNome), f = await G.ask(`Renomear ${x.nome}`, '', [{ name: 'nome', label: 'Nome', required: true, value: x.nome }]);
    if (f) await mudar(tipo, x.id, { nome: f.nome }, 'Nome atualizado'); }); });
}
async function incluir(tipo) {
  const salas = { name: 'sala_id', label: 'Sala', options: E.salas.filter((s) => s.ativo).map((s) => [s.id, s.nome]) }, nome = (label) => ({ name: 'nome', label, required: true });
  const t = { sala: ['Incluir sala', [nome('Nome da sala'), { name: 'tipo', label: 'Tipo', options: Object.entries(D.tipos_sala) }, { name: 'andar', label: 'Andar' }]],
    leito: ['Incluir leito', [nome('Código do leito'), { name: 'tipo', label: 'Tipo', options: Object.entries(D.tipos_leito) }, { name: 'ala', label: 'Ala' }]],
    equipamento: ['Incluir equipamento', [nome('Nome do equipamento'), { name: 'modalidade', label: 'Modalidade do exame', options: E.modalidades.map((m) => [m, m.replace(/_/g, ' ')]) }, salas]],
    poltrona: ['Incluir poltrona', [nome('Código'), { name: 'tipo', label: 'Tipo', options: [['poltrona', 'Poltrona'], ['leito', 'Leito de infusão']] }, salas]] }[tipo];
  const f = await G.ask(t[0], '', t[1]); if (!f) return;
  E = await G.api('POST', `/branches/${E.unidade.id}/structure`, { tipo_item: tipo, ...f }); pintar(); G.toast('Incluído'); D = await G.api('GET', '/branches'); desenhar();
}
export function iniciarUnidades(g) { G = g; $('#unNova').onclick = G.run(nova); }
