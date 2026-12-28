// Croft — tela da cópia de segurança (ADR-696). O arquivo é montado e cifrado aqui, no navegador; a senha dele não sai deste computador.
import { escritor, testar } from './copia.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, rodando = false;
const tam = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`).replace('.', ',');
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), dateStyle: 'short', timeStyle: 'short' });
const hash = async (blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');
const andar = (t, v, max) => { $('#bsAndamento').hidden = !t; $('#bsPasso').textContent = t ?? ''; if (max) { $('#bsBarra').max = max; $('#bsBarra').value = v; } else $('#bsBarra').removeAttribute('value'); };
const avisar = (ev) => { if (rodando) ev.preventDefault(); };

function desenhar(r) {
  const u = r.ultima;
  $('#bsSituacao').innerHTML = !u ? '<p class="aviso-faixa">Ainda não há nenhuma cópia concluída. Se o banco de dados se perder, os dados do hospital se perdem junto.</p>'
    : u.dias >= r.aviso_dias ? `<p class="aviso-faixa">A última cópia tem ${u.dias} dias (${quando(u.em)}). Gere uma nova.</p>` : `<p>Última cópia: ${quando(u.em)}. ${u.testada ? 'Arquivo testado.' : 'Falta testar o arquivo, logo abaixo.'}</p>`;
  $('#bsHist').innerHTML = r.copias.length ? G.table([
    ['Quando', (c) => quando(c.em)], ['Por', (c) => esc(c.por)], ['Situação', (c) => (c.concluida ? 'Concluída' : '<span class="muted">Não terminou</span>')],
    ['Linhas', (c) => (c.linhas === null ? '—' : c.linhas.toLocaleString('pt-BR'))], ['Tamanho', (c) => (c.bytes === null ? '—' : tam(c.bytes))],
    ['Arquivo testado', (c) => (c.testada_em ? `${quando(c.testada_em)}<div class="sub">${esc(c.testada_por)}</div>` : c.concluida ? '<span class="muted">não</span>' : '—')]], r.copias)
    : '<p class="muted estado-vazio">Nenhuma cópia gerada.</p>';
}
export async function carregarCopia() {
  desenhar(await G.api('GET', '/backups'));
  const m = G.getMe()?.tipo_acesso === 'usuario' ? await G.api('GET', '/auth/mfa') : null;   // pede só o que a pessoa precisa informar
  $('#bsConta').parentElement.hidden = !m || m.pelo_provedor; $('#bsConta').required = !!m && !m.pelo_provedor;
  $('#bsCod').parentElement.hidden = !m?.ativa; $('#bsCod').required = !!m?.ativa;
  $('#bsForm').hidden = !m; if (!m) $('#bsFim').innerHTML = '<p class="muted">Para gerar a cópia, entre com o seu e-mail e senha: a chave de API não pode.</p>';
}

async function gerar() {
  const s1 = $('#bsSenha').value;
  if (s1.length < 12) throw new Error('A senha da cópia precisa de pelo menos 12 caracteres.');
  if (s1 !== $('#bsSenha2').value) throw new Error('As duas senhas da cópia não são iguais.');
  const minha = $('#bsConta').value;
  if (s1 === minha) throw new Error('Use para a cópia uma senha diferente da sua senha do sistema.');
  andar('Preparando…');
  const c = await G.api('POST', '/backups', { senha: minha || 'provedor', ...($('#bsCod').value.trim() ? { codigo: $('#bsCod').value.trim() } : {}) });
  const me = G.getMe(), partes = [], n = {}; let linhas = 0, pos = { tabela: 0, depois: null };
  const w = await escritor(s1, { em: c.em, hospital: me.tenant }, (u) => { partes.push(u); });
  while (pos) {
    let r, falha;
    for (let t = 0; t < 4 && !r; t++) { try { r = await G.api('POST', `/backups/${c.id}/part`, pos); } catch (e) { if (e.status && e.status < 500 && e.status !== 429) throw e; falha = e; await new Promise((ok) => setTimeout(ok, 1500 * (t + 1))); } }
    if (!r) throw falha;
    if (r.texto) await w.bloco(r.texto);
    for (const [k, q] of Object.entries(r.n)) { n[k] = (n[k] ?? 0) + q; linhas += q; }
    pos = r.proximo; andar(`Copiando: ${linhas.toLocaleString('pt-BR')} de cerca de ${c.linhas.toLocaleString('pt-BR')} linhas`, Math.min(linhas, c.linhas), Math.max(c.linhas, 1));
  }
  await w.fechar({ hospital_id: me.tenant_id, tabelas: n, linhas, omitidas: c.omitidas });
  andar('Conferindo o arquivo…');
  const arq = new Blob(partes, { type: 'application/octet-stream' });
  await testar(arq, s1);
  const nome = `croft-copia-${G.hoje()}.croft`, href = URL.createObjectURL(arq);
  desenhar(await G.api('POST', `/backups/${c.id}/finish`, { sha256: await hash(arq), bytes: arq.size, linhas }));
  Object.assign(document.createElement('a'), { href, download: nome }).click(); setTimeout(() => URL.revokeObjectURL(href), 600_000);
  $('#bsForm').reset();
  $('#bsFim').innerHTML = `<p><b>Cópia pronta:</b> ${esc(nome)} (${tam(arq.size)}). Guarde em dois lugares fora deste computador, como um pendrive e um HD externo. Anote a senha em lugar seguro: sem ela, ninguém abre a cópia, nem o suporte.</p>`;
}
async function testarArquivo() {
  const arq = $('#bsArq').files[0]; if (!arq) return;
  andar('Abrindo o arquivo…');
  const r = await testar(arq, $('#bsTesteSenha').value, (v, m) => andar('Conferindo o arquivo…', v, m)), reg = await G.api('POST', '/backups/verified', { sha256: await hash(arq) });
  desenhar(reg); $('#bsTeste').reset();
  $('#bsFim').innerHTML = `<p><b>O arquivo está inteiro:</b> cópia de ${quando(r.info.em)}, ${r.linhas.toLocaleString('pt-BR')} linhas em ${r.tabelas} tabelas.${reg.registrada ? '' : ' Ela não está na lista abaixo: foi gerada em outra instalação ou não terminou.'}</p>`;
}
export function iniciarCopia(g) {
  G = g;
  const ligar = (form, fn) => { $(form).onsubmit = (ev) => { ev.preventDefault(); if (rodando) return; G.run(async () => {
    const bs = document.querySelectorAll('#tab-copiaseg form button'); rodando = true; bs.forEach((b) => { b.disabled = true; }); $('#bsFim').innerHTML = ''; addEventListener('beforeunload', avisar);
    try { await fn(); } finally { rodando = false; andar(null); bs.forEach((b) => { b.disabled = false; }); removeEventListener('beforeunload', avisar); }
  })(); }; };
  ligar('#bsForm', gerar); ligar('#bsTeste', testarArquivo);
}
