// Croft — login em duas etapas (ADR-695): etapa do código no login, cadastro do aplicativo e exigência do hospital.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null;
const EXIGIR = [['ninguem', 'Ninguém: cada pessoa decide'], ['admin', 'Administradores e suporte'], ['todos', 'Todos os usuários']];

/** Depois da senha certa: pede o código no próprio cartão de login. Resolve com o token da sessão, ou null se a pessoa voltar. */
export function pedirCodigo(desafio) {
  $('#loginForm').hidden = true; $('#codForm').hidden = false; $('#codErro').textContent = ''; $('#codNum').value = ''; $('#codNum').focus();
  return new Promise((resolver, rejeitar) => {
    const fim = (fn, v) => { $('#codForm').hidden = true; $('#loginForm').hidden = false; $('#codNum').value = ''; fn(v); };
    $('#codVoltar').onclick = () => fim(resolver, null);
    $('#codForm').onsubmit = async (ev) => {
      ev.preventDefault(); $('#codErro').textContent = ''; $('#codBtn').disabled = true;
      try {
        const r = await fetch('/api/v1/auth/login/code', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ desafio, codigo: $('#codNum').value.trim() }) });
        const j = await r.json().catch(() => ({}));
        if (r.ok) return fim(resolver, j);
        const e = new Error(j?.erro?.mensagem ?? `Falha no login (HTTP ${r.status})`);
        if (['DESAFIO_VENCIDO', 'MUITAS_TENTATIVAS'].includes(j?.erro?.codigo)) return fim(rejeitar, e);
        $('#codErro').textContent = r.status === 400 ? 'O código tem 6 números (ou 10 letras e números, se for de recuperação).' : e.message; $('#codNum').select();
      } catch (e) { $('#codErro').textContent = 'Sem conexão. Tente de novo.'; } finally { $('#codBtn').disabled = false; }
    };
  });
}

const seguro = (fn) => async (ev) => { ev?.preventDefault?.(); const m = $('#mfErro'); if (m) m.textContent = ''; try { await fn(ev); } catch (e) { const x = $('#mfErro'); if (x) { x.textContent = e.message; } else G.toast(e.message, true); } };
/** Tela do cadastro: senha → QR e código → códigos de recuperação. Obrigatória quando o hospital exige. */
export async function telaDuasEtapas(obrigatoria) {
  $('#login').hidden = true; $('#booting').hidden = true; $('#app').hidden = true; $('#mfScreen').hidden = false;
  const corpo = $('#mfCorpo'), sair = () => { $('#mfScreen').hidden = true; corpo.innerHTML = ''; $('#app').hidden = false; };
  $('#mfSair').hidden = false; $('#mfSair').textContent = obrigatoria ? 'Sair do sistema' : 'Voltar'; $('#mfSair').onclick = () => (obrigatoria ? $('#logout').click() : sair());
  const erro = '<p id="mfErro" class="error" role="alert"></p>', s = await G.api('GET', '/auth/mfa');
  const mostrarCodigos = (l, titulo) => {
    $('#mfSair').hidden = true;
    corpo.innerHTML = `<p><b>${esc(titulo)}</b></p><p>Guarde estes códigos de recuperação fora do celular. Cada um entra uma vez no lugar do código do aplicativo, se você perder o celular. Eles não aparecem de novo.</p>
      <pre class="mf-codigos" id="mfCodigos">${l.map(esc).join('\n')}</pre><div class="mf-fim"><button type="button" id="mfBaixar">Baixar em arquivo</button>
      <label class="inline"><input type="checkbox" id="mfGuardei"> Guardei os códigos</label><button type="button" class="primary" id="mfFim" disabled>Concluir</button></div>`;
    $('#mfBaixar').onclick = () => { const href = URL.createObjectURL(new Blob([`Croft: códigos de recuperação do login\r\n\r\n${l.join('\r\n')}\r\n`], { type: 'text/plain' }));
      Object.assign(document.createElement('a'), { href, download: 'croft-codigos-de-recuperacao.txt' }).click(); setTimeout(() => URL.revokeObjectURL(href), 60_000); };
    $('#mfGuardei').onchange = () => { $('#mfFim').disabled = !$('#mfGuardei').checked; };
    $('#mfFim').onclick = async () => { $('#mfScreen').hidden = true; corpo.innerHTML = ''; if (obrigatoria) await G.boot(); else $('#app').hidden = false; };
  };
  const campoSenha = s.pelo_provedor ? '' : '<label>Sua senha <input type="password" id="mfSenha" autocomplete="current-password" required></label>';
  const senha = () => $('#mfSenha')?.value || 'provedor';
  const campoCodigo = '<label>Código do aplicativo <input id="mfCod" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></label>';
  if (s.ativa) {
    corpo.innerHTML = `<p>Ativas desde ${new Date(s.desde).toLocaleDateString('pt-BR')}. Você tem ${s.codigos_restantes} código(s) de recuperação sem uso.</p>
      <form id="mfForm">${campoSenha}${campoCodigo}<button class="primary" value="codigos">Gerar códigos de recuperação novos</button>${s.obrigatoria ? '<p class="muted small">O hospital exige as duas etapas. Para trocar de celular, desative e cadastre o novo em seguida.</p>' : ''}
      <button value="desativar">Desativar as duas etapas</button>${erro}</form>`;
    $('#mfForm').onsubmit = seguro(async (ev) => {
      const b = { senha: senha(), codigo: $('#mfCod').value };
      if (ev.submitter?.value !== 'desativar') return mostrarCodigos((await G.api('POST', '/auth/mfa/recovery-codes', b)).codigos, 'Códigos novos. Os anteriores não valem mais.');
      await G.api('POST', '/auth/mfa/disable', b); G.toast('Duas etapas desativadas'); return telaDuasEtapas(s.obrigatoria);
    });
    return;
  }
  corpo.innerHTML = `<p>${obrigatoria ? 'O hospital exige as duas etapas no seu login. ' : ''}Depois da senha, o sistema pede um código que muda a cada 30 segundos no seu celular. Quem descobrir só a senha não entra.</p>
    <p class="muted small">Instale um aplicativo autenticador gratuito: Google Authenticator, Microsoft Authenticator, Aegis ou outro.</p><form id="mfForm">${campoSenha}<button class="primary">Continuar</button>${erro}</form>`;
  $('#mfSenha')?.focus();
  $('#mfForm').onsubmit = seguro(async () => {
    const r = await G.api('POST', '/auth/mfa/start', { senha: senha() });
    corpo.innerHTML = `<p>No aplicativo, adicione uma conta e aponte a câmera para o código:</p><div class="mf-qr"><img alt="Código QR para o aplicativo autenticador" src="data:image/svg+xml,${encodeURIComponent(r.qr)}"></div>
      <p class="muted small">No próprio celular? Digite esta chave no aplicativo: <code id="mfChave">${esc(r.segredo.match(/.{1,4}/g).join(' '))}</code></p><form id="mfForm">${campoCodigo}<button class="primary">Ativar</button>${erro}</form>`;
    $('#mfCod').focus();
    $('#mfForm').onsubmit = seguro(async () => mostrarCodigos((await G.api('POST', '/auth/mfa/confirm', { codigo: $('#mfCod').value })).codigos, 'Duas etapas ativas.'));
  });
}

/** Cartão em Usuários e Acessos: de quem o hospital exige. */
export async function cartaoExigencia() {
  const p = await G.api('GET', '/auth/mfa/policy'), u = p.usuarios;
  $('#mfPolitica').innerHTML = `<form id="mfPolForm" class="toolbar"><label class="inline">Exigir de <select id="mfExigir">${EXIGIR.map(([v, n]) => `<option value="${v}"${v === p.exigir ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    <button>Salvar</button><button type="button" id="mfMinha">As minhas duas etapas</button></form><p class="muted small">${u.com_duas_etapas} de ${u.total} usuário(s) ativos usam; ${u.administradores_com} de ${u.administradores} entre administração e suporte. Quem ainda não cadastrou
    faz isso na próxima tela que abrir. O login pelo provedor do hospital (SSO) não pede o código.${p.alterado_por ? ` Alterado por ${esc(p.alterado_por)}.` : ''}</p>`;
  $('#mfMinha').onclick = G.run(() => telaDuasEtapas(false));
  $('#mfPolForm').onsubmit = (ev) => { ev.preventDefault(); G.run(async () => {
    const v = $('#mfExigir').value; if (v !== 'ninguem' && !confirm(`Exigir as duas etapas de: ${EXIGIR.find((x) => x[0] === v)[1]}? Quem não cadastrou só volta a usar o sistema depois de cadastrar.`)) return;
    await G.api('PUT', '/auth/mfa/policy', { exigir: v }); G.toast('Exigência salva'); await cartaoExigencia();
  })(); };
}
export const situacaoUsuario = (u) => (u.duas_etapas ? '<div class="sub">duas etapas ativas</div>' : '');
export const botaoZerar = (u) => (u.duas_etapas ? `<button class="sm" data-mf-zerar="${u.id}">Zerar duas etapas</button>` : '');
export function ligarZerar(usuarios, recarregar) {
  document.querySelectorAll('[data-mf-zerar]').forEach((b) => b.onclick = G.run(async () => {
    const u = usuarios.find((x) => x.id === b.dataset.mfZerar);
    const r = await G.ask('Zerar as duas etapas', `<p>Use quando ${esc(u.nome)} perdeu o celular e os códigos de recuperação. Confirme antes que é a própria pessoa pedindo: ela volta a entrar só com a senha, e as sessões abertas dela são encerradas.</p>`,
      [{ name: 'motivo', label: 'Motivo', required: true }]);
    if (!r) return;
    await G.api('POST', `/users/${u.id}/mfa/reset`, { motivo: r.motivo }); G.toast('Duas etapas zeradas'); recarregar();
  }));
}
export function iniciarDuasEtapas(g) { G = g; }
