// Croft — leva 3 de melhorias (ADR-360 a ADR-369), tudo no navegador e sem serviço pago:
// aplicativo instalável, notificações, modo painel (TV), ditado por voz, leitor de código pela câmera, tour,
// novidades e ficha rápida do paciente. Colunas das tabelas ficam em tabelas.js; carga da semana em telas.js.
import { idadeCompleta, iniciais } from './pep.js';
import { lerCodigo39 } from './codigo39.js';
import { icone } from './icones.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = { get: (k, d = null) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* */ } } };
const hora = (d = new Date()) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dataBr = (iso) => new Date(iso).toLocaleDateString('pt-BR');
const visivel = (el) => el && el.getClientRects().length > 0 && !el.closest('[hidden]');

// ------------------------------------------------------------------ ADR-360: aplicativo instalável
let pedidoInstalar = null;
addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); pedidoInstalar = ev; document.getElementById('instalarBtn')?.removeAttribute('hidden'); });
export function registrarAplicativo() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('/sw.js').catch(() => { /* sem SW: segue normal */ });
}
async function instalar() {
  if (!pedidoInstalar) { alert('Para instalar, use o menu do navegador: "Instalar Croft" ou "Adicionar à tela inicial".'); return; }
  pedidoInstalar.prompt(); await pedidoInstalar.userChoice.catch(() => null); pedidoInstalar = null;
  document.getElementById('instalarBtn')?.setAttribute('hidden', '');
}

// ------------------------------------------------------------------ ADR-361: notificações do navegador
const LS_NOT = 'lsNotificacoes';
function notificacoes() {
  let antes = null;
  document.addEventListener('ls:meudia', async (ev) => {
    const d = ev.detail; const agora = Object.fromEntries((d?.indicadores ?? []).map((i) => [i.id, i]));
    const anterior = antes; antes = agora;
    if (!anterior || ls.get(LS_NOT) !== 'sim' || !('Notification' in window) || Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible' && document.hasFocus()) return;   // está olhando a tela: o contador do menu basta
    const novos = Object.values(agora).filter((i) => i.tom !== 'ok' && i.total > (anterior[i.id]?.total ?? 0));
    for (const i of novos.slice(0, 3)) {
      // só contagem e nome da tela: nada de paciente na notificação (aparece na tela bloqueada do computador)
      const corpo = `${i.descricao} (+${i.total - (anterior[i.id]?.total ?? 0)})`;
      const opcoes = { body: corpo, tag: `ls-${i.id}`, icon: '/app-icones/croft-192.png', data: { url: `/#/${i.aba}` } };
      try { const reg = await navigator.serviceWorker?.getRegistration(); if (reg) { await reg.showNotification(i.titulo, opcoes); continue; } } catch { /* */ }
      const n = new Notification(i.titulo, opcoes); n.onclick = () => { focus(); location.hash = `#/${i.aba}`; n.close(); };
    }
  });
}
async function alternarNotificacoes(caixa) {
  if (!('Notification' in window)) { alert('Este navegador não mostra notificações.'); if (caixa) caixa.checked = false; return; }
  const querer = caixa ? caixa.checked : ls.get(LS_NOT) !== 'sim';
  if (querer && Notification.permission !== 'granted') {
    const p = await Notification.requestPermission();
    if (p !== 'granted') { alert('O navegador bloqueou as notificações. Libere nas configurações do site e tente de novo.'); if (caixa) caixa.checked = false; return; }
  }
  ls.set(LS_NOT, querer ? 'sim' : 'nao'); if (caixa) caixa.checked = querer;
}

// ------------------------------------------------------------------ ADR-364: ditado por voz (opcional, desligado por padrão)
const LS_DIT = 'lsDitado';
const Reconhecedor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
const DIT_ERROS = { 'not-allowed': 'O microfone está bloqueado: clique no cadeado ao lado do endereço do site e permita o microfone.',
  'service-not-allowed': 'O navegador não permitiu a transcrição aqui. Use o Chrome ou o Edge atualizados.',
  'audio-capture': 'Nenhum microfone encontrado. Confira se ele está ligado e escolhido no sistema.',
  'language-not-supported': 'Este navegador não transcreve em português. Use o Chrome ou o Edge atualizados.',
  network: 'O serviço de transcrição do navegador não respondeu. Confira a internet ou use o Chrome ou o Edge.' };
function ditado() {
  if (!Reconhecedor) return;
  let ativo = null;   // { ta, parar } do campo que está ouvindo
  // Primeiro tenta transcrever no próprio computador; sem o pacote de português o Chrome recusa, e aí vai pelo serviço do navegador
  // (ADR-674). Não use SpeechRecognition.available() para descobrir antes: derruba a página em alguns navegadores Chromium.
  let local = true;
  const juntar = (a, b) => (a && b ? `${a.replace(/\s+$/, '')} ${b.replace(/^\s+/, '')}` : a || b);
  function iniciar(ta, b, dizer) {
    let base = ta.value, dito = '', parcial = '', nosso = false, querer = true, vazias = 0, rec = null, erro = null;
    const mostrar = () => { nosso = true; ta.value = juntar(base, juntar(dito, parcial)); ta.dispatchEvent(new Event('input', { bubbles: true })); nosso = false; };
    // o que for digitado durante o ditado vale: vira a nova base
    const digitou = () => { if (!nosso) { base = ta.value; dito = ''; parcial = ''; } };
    const fim = (msg) => {
      querer = false; ta.removeEventListener('input', digitou); b.classList.remove('gravando'); b.setAttribute('aria-pressed', 'false');
      if (ativo?.ta === ta) ativo = null;
      dizer(msg ?? '');
    };
    const ouvir = () => {
      rec = new Reconhecedor(); erro = null;
      rec.lang = 'pt-BR'; rec.continuous = true; rec.interimResults = true;   // mostra o texto ao vivo enquanto fala
      if ('processLocally' in rec) rec.processLocally = local;
      rec.onstart = () => querer && dizer('Ouvindo… fale; clique de novo para parar.');
      rec.onresult = (e) => {
        vazias = 0; parcial = '';
        for (let i = e.resultIndex; i < e.results.length; i += 1) {
          const t = e.results[i][0].transcript.trim();
          if (e.results[i].isFinal) dito = juntar(dito, t); else parcial = juntar(parcial, t);
        }
        mostrar();
      };
      rec.onerror = (e) => { erro = e.error; };
      rec.onend = () => {
        if (parcial) { dito = juntar(dito, parcial); parcial = ''; }   // a última frase não se perde ao parar
        if (!ta.isConnected || !querer) return fim();
        if (local && ['language-not-supported', 'service-not-allowed', 'network'].includes(erro)) { local = false; return religar(); }
        if (erro && erro !== 'no-speech' && erro !== 'aborted') return fim(DIT_ERROS[erro] ?? 'Não foi possível transcrever agora.');
        // o navegador encerra sozinho no silêncio: volta a ouvir até a pessoa parar, ou desiste depois de três silêncios seguidos
        vazias += 1;
        if (vazias >= 3) return fim('Não ouvi nada; confira o microfone e clique para tentar de novo.');
        return religar();
      };
      rec.start();
    };
    const religar = () => { try { ouvir(); } catch { fim('Não foi possível continuar o ditado.'); } };
    ta.addEventListener('input', digitou);
    b.classList.add('gravando'); b.setAttribute('aria-pressed', 'true');
    ativo = { ta, parar: () => { querer = false; try { rec?.stop(); } catch { fim(); } } };
    try { ouvir(); } catch { fim('Não foi possível iniciar o ditado.'); }
  }
  const equipar = (raiz) => raiz.querySelectorAll?.('textarea:not([data-ditado])').forEach((ta) => {
    if (ls.get(LS_DIT) !== 'sim' || ta.readOnly || ta.disabled) return;
    ta.dataset.ditado = '1';
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'dit-btn'; b.title = 'Ditar (fale em português; clique de novo para parar)'; b.innerHTML = `${icone('microfone')}<span class="sr-only">Ditar</span>`;
    b.setAttribute('aria-pressed', 'false');
    ta.after(b);
    const aviso = document.createElement('small');
    aviso.className = 'dit-aviso'; aviso.hidden = true; aviso.setAttribute('aria-live', 'polite');
    b.after(aviso);
    const dizer = (txt) => { aviso.textContent = txt; aviso.hidden = !txt; };
    b.addEventListener('click', (ev) => {
      ev.preventDefault();
      const era = ativo?.ta;
      ativo?.parar();
      if (era !== ta) iniciar(ta, b, dizer);   // clicar em outro campo passa o ditado para ele
    });
  });
  equipar(document);
  // fechar a janela (Confirmar, Fechar, Esc) desliga o microfone
  document.addEventListener('close', () => ativo?.parar(), true);
  new MutationObserver((ms) => { if (ativo && !ativo.ta.isConnected) ativo.parar(); ms.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && equipar(n.matches?.('textarea') ? n.parentElement : n))); })
    .observe(document.body, { childList: true, subtree: true });
  return equipar;
}

// ------------------------------------------------------------------ preferências extras: notificações e ditado
function prefsExtras(equiparDitado) {
  const dlg = document.getElementById('prefs');
  if (!dlg || dlg.querySelector('.prefs-extras')) return;
  const fs = document.createElement('fieldset');
  fs.className = 'prefs-extras';
  fs.innerHTML = `<legend>Recursos do navegador</legend>
    <label class="prefs-chk"><input type="checkbox" id="prNotif"> Notificar novos alertas quando o sistema estiver em outra janela
      <small>Só a contagem e a tela, sem nome de paciente.</small></label>
    ${Reconhecedor ? `<label class="prefs-chk"><input type="checkbox" id="prDitado"> Ditado por voz nos campos de texto
      <small>Em alguns navegadores o áudio é transcrito por um serviço do próprio navegador, fora do hospital. Use só se a política do hospital permitir.</small></label>` : ''}`;
  dlg.querySelector('.actions').before(fs);
  const n = fs.querySelector('#prNotif'), d = fs.querySelector('#prDitado');
  const sync = () => { n.checked = ls.get(LS_NOT) === 'sim' && 'Notification' in window && Notification.permission === 'granted'; if (d) d.checked = ls.get(LS_DIT) === 'sim'; };
  document.getElementById('prefsBtn')?.addEventListener('click', sync); sync();
  n.addEventListener('change', () => alternarNotificacoes(n));
  d?.addEventListener('change', () => {
    ls.set(LS_DIT, d.checked ? 'sim' : 'nao');
    if (d.checked) equiparDitado?.(document);
    else document.querySelectorAll('.dit-btn').forEach((b) => { b.previousElementSibling?.removeAttribute('data-ditado'); if (b.nextElementSibling?.matches('.dit-aviso')) b.nextElementSibling.remove(); b.remove(); });
  });
}

// ------------------------------------------------------------------ ADR-362: modo painel (TV do posto)
function modoPainel() {
  let ultimo = null, relogio, troca;
  const ov = document.createElement('div');
  ov.id = 'modoPainel'; ov.className = 'modo-painel'; ov.hidden = true;
  document.body.append(ov);
  const desenhar = () => {
    if (ov.hidden || !ultimo) return;
    const d = ultimo;
    const ind = d.indicadores ?? [];
    ov.innerHTML = `<header class="mp-topo"><div><span class="mp-hosp">${esc(d.hospital)}</span><h1>Painel do plantão</h1><span class="mp-data">${esc(d.data)}</span></div>
        <div class="mp-relogio" aria-live="off">${hora()}</div>
        <button type="button" class="mp-sair" title="Sair do modo painel (Esc)">Sair</button></header>
      <div class="mp-cartoes">${ind.map((i) => `<div class="mp-cartao tom-${esc(i.tom)}"><span class="mp-ico">${icone(i.icone)}</span>
        <span class="mp-tit">${esc(i.titulo)}</span><b>${Number(i.total)}</b><span class="mp-desc">${esc(i.descricao)}</span></div>`).join('')}</div>
      ${d.semana ? `<h2 class="mp-sem-tit">Agenda dos próximos 7 dias</h2><div class="mp-semana">${d.semana.map((x, k) => `<div><b>${x.total}</b><small>${k === 0 ? 'hoje' : esc(x.dia)}</small></div>`).join('')}</div>` : ''}
      <footer class="mp-rodape"><span class="md-ao-vivo"><i></i>ao vivo · atualizado às ${hora()}</span><span>Só contagens: nenhum dado de paciente nesta tela.</span></footer>`;
    ov.querySelector('.mp-sair').addEventListener('click', sair);
  };
  const sair = () => {
    ov.hidden = true; document.body.classList.remove('modo-painel'); clearInterval(relogio); clearInterval(troca);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
  const entrar = (dados) => {
    if (dados) ultimo = dados;
    ov.hidden = false; document.body.classList.add('modo-painel'); desenhar();
    ov.requestFullscreen?.().catch(() => {});
    relogio = setInterval(() => { const r = ov.querySelector('.mp-relogio'); if (r) r.textContent = hora(); }, 10000);
    troca = setInterval(() => ov.querySelector('.mp-cartoes')?.classList.toggle('realce'), 8000);
  };
  document.addEventListener('ls:meudia', (ev) => { ultimo = ev.detail; desenhar(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !ov.hidden) sair(); });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && !ov.hidden && ov.dataset.tela === '1') sair(); ov.dataset.tela = document.fullscreenElement ? '1' : ''; });
  document.addEventListener('click', (ev) => { if (ev.target.closest('[data-painel]')) entrar(); });
  return entrar;
}

// ------------------------------------------------------------------ ADR-365: leitor de código pela câmera
const temLeitor = () => !!navigator.mediaDevices?.getUserMedia;
export async function lerCodigo(titulo = 'Aponte para a pulseira, a etiqueta ou o QR') {
  if (!temLeitor()) { alert('Este navegador não abre a câmera. Use o leitor USB (ele digita como um teclado) ou digite o código.'); return null; }
  const dlg = document.createElement('dialog');
  dlg.className = 'leitor';
  dlg.innerHTML = `<h3>${icone('codigo')}${titulo}</h3><div class="leitor-video"><video playsinline muted></video><i class="leitor-mira"></i></div>
    <p class="muted small">Deixe o código deitado, inteiro e bem iluminado dentro da moldura. A imagem não é gravada nem enviada.</p>
    <div class="actions"><button type="button" data-fechar>Cancelar</button></div>`;
  document.body.append(dlg); dlg.showModal();
  const video = dlg.querySelector('video');
  let stream, parar = false;
  const fim = (v) => { parar = true; stream?.getTracks().forEach((t) => t.stop()); dlg.close(); dlg.remove(); return v; };
  return new Promise(async (ok) => {
    dlg.querySelector('[data-fechar]').addEventListener('click', () => ok(fim(null)));
    dlg.addEventListener('cancel', () => ok(fim(null)));
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
      video.srcObject = stream; await video.play();
      // sem leitor próprio no navegador (iPhone, Firefox): o do Croft, que lê o Código 39 da pulseira e das etiquetas (ADR-701)
      const suportados = 'BarcodeDetector' in window ? await BarcodeDetector.getSupportedFormats?.().catch(() => []) ?? [] : [];
      const tela = document.createElement('canvas'), pincel = tela.getContext('2d', { willReadFrequently: true });
      const quadro = () => { const k = Math.min(1, 1600 / video.videoWidth); tela.width = Math.round(video.videoWidth * k); tela.height = Math.round(video.videoHeight * k); pincel.drawImage(video, 0, 0, tela.width, tela.height); return pincel.getImageData(0, 0, tela.width, tela.height); };
      const det = !suportados.includes('code_39') ? { detect: async () => { const t = lerCodigo39(quadro()); return t ? [{ rawValue: t }] : []; } } : new BarcodeDetector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'data_matrix'].filter((f) => suportados.includes(f)) });
      const tentar = async () => {
        if (parar) return;
        try { const r = await det.detect(video); if (r[0]?.rawValue) return ok(fim(r[0].rawValue.trim())); } catch { /* quadro ruim: tenta o próximo */ }
        setTimeout(tentar, 250);
      };
      tentar();
    } catch { alert('Não foi possível abrir a câmera. Verifique a permissão do navegador.'); ok(fim(null)); }
  });
}

// ------------------------------------------------------------------ ADR-367: tour de primeiro acesso
const LS_TOUR = 'lsTourVisto';
const PASSOS = [
  ['#navBusca', 'Buscar tela ou paciente', 'Ache qualquer tela ou paciente daqui (ou com Ctrl+K). Sem digitar nada, mostra as últimas telas abertas e os favoritos.'],
  ['#tabs .nav-item[data-aba="inicio"]', 'Início', 'O Meu dia com as pendências do seu perfil, ao vivo, e logo abaixo os módulos. Clique num cartão para ir direto à tela.'],
  ['#tabs .nav-secao[data-secao="clinico"]', 'Menu por seções', 'Atendimento, Clínico, Apoio e logística, Gestão financeira e Configurações. Um grupo aberto por vez; os números mostram o que está pendente.'],
  ['.user-linha', 'Sua conta', 'Clique aqui para Minha conta, Novidades, Preferências (texto, contraste, notificações), tema claro ou escuro, trocar senha e sair.'],
  ['#conexao', 'Conexão', 'Mostra se o servidor está respondendo. Se cair, uma faixa avisa na tela.'],
  [null, 'Atalhos', 'Pressione ? a qualquer momento para ver os atalhos de teclado. Bom trabalho!'],
];
function tour(forcar = false) {
  if (!forcar && ls.get(LS_TOUR)) return;
  const passos = PASSOS.filter(([sel]) => !sel || visivel(document.querySelector(sel)));
  let k = 0;
  const foco = document.createElement('div'); foco.className = 'tour-foco';
  const caixa = document.createElement('div'); caixa.className = 'tour-caixa'; caixa.setAttribute('role', 'dialog'); caixa.setAttribute('aria-live', 'polite');
  document.body.append(foco, caixa);
  const fechar = () => { ls.set(LS_TOUR, '1'); foco.remove(); caixa.remove(); removeEventListener('resize', mostrar); };
  function mostrar() {
    const [sel, tit, txt] = passos[k];
    const alvo = sel && document.querySelector(sel);
    const r = alvo?.getBoundingClientRect();
    if (r) Object.assign(foco.style, { display: 'block', left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
    else foco.style.display = 'none';
    caixa.innerHTML = `<span class="tour-passo">${k + 1} de ${passos.length}</span><h3>${esc(tit)}</h3><p>${esc(txt)}</p>
      <div class="actions"><button type="button" data-pular>${k === passos.length - 1 ? 'Fechar' : 'Pular'}</button>
      ${k < passos.length - 1 ? '<button type="button" class="primary" data-prox>Próximo</button>' : '<button type="button" class="primary" data-pular>Começar</button>'}</div>`;
    const w = Math.min(340, innerWidth - 24);
    const left = r ? Math.min(Math.max(12, r.right + 16 + w > innerWidth ? r.left : r.right + 16), innerWidth - w - 12) : (innerWidth - w) / 2;
    const top = r ? Math.min(Math.max(12, r.right + 16 + w > innerWidth ? r.bottom + 14 : r.top), innerHeight - 220) : innerHeight / 3;
    Object.assign(caixa.style, { left: `${left}px`, top: `${top}px`, width: `${w}px` });
    caixa.querySelectorAll('[data-pular]').forEach((b) => b.addEventListener('click', fechar));
    caixa.querySelector('[data-prox]')?.addEventListener('click', () => { k += 1; mostrar(); });
    caixa.querySelector('.primary')?.focus();
  }
  addEventListener('resize', mostrar);
  mostrar();
}

// ------------------------------------------------------------------ ADR-368: novidades do sistema
export const NOVIDADES = [
  { versao: '2027-01-a', data: 'janeiro de 2027', titulo: 'Glicemia no internado, material por cirurgia e preparo antes da cirurgia', aba: 'glicemia', itens: [
    ['Glicemia no internado', 'O médico prescreve as faixas de insulina e o sistema lê a dose de cada medida. Abaixo de 70 mg/dL, pede a conduta e nova medida em 15 minutos.'],
    ['Material por cirurgia', 'Lista padrão por procedimento e cirurgião, separação antes e conferência depois. O estoque é acertado e a comparação mostra o que sempre sobra.'],
    ['Preparo antes da cirurgia', 'Plano de exercício, nutrição e respiração para a cirurgia grande, com uma conversa por semana até o dia.'],
  ] },
  { versao: '2026-12-zzzzzzzzzzzzzzzzzz', data: 'janeiro de 2027', titulo: 'Paciente internado: visita diária, trombose e sepse', aba: 'visitadiaria', itens: [
    ['Visita diária', 'Cada internado com o que precisa de atenção hoje: sinais vitais, sondas, antibiótico, exames e alta. A equipe define as metas, e o que ficou aberto aparece no dia seguinte.'],
    ['Prevenção de trombose', 'Risco do paciente clínico e do cirúrgico, com a decisão do médico. A lista mostra quem está sem avaliação e quem tem o remédio decidido e não prescrito.'],
    ['Sepse', 'Alerta quando os sinais vitais pioram e relógio da primeira hora para lactato, hemocultura e antibiótico.'],
  ] },
  { versao: '2026-12-zzzzzzzzzzzzzzzzz', data: 'dezembro de 2026', titulo: 'Pós-operatório, aproveitamento das salas e reinternação', aba: 'posoperatorio', itens: [
    ['Pós-operatório', 'A lista de quem ligar depois da cirurgia, com roteiro da ferida e dos sinais de alarme. A suspeita de infecção vai para a CCIH na mesma tela.'],
    ['Aproveitamento do centro cirúrgico', 'Ocupação, atraso da primeira cirurgia, troca entre pacientes, suspensões com o motivo e tempo previsto e real.'],
    ['Reinternação', 'Quem voltou em até 30 dias da alta, com a análise da equipe e a taxa de cada mês. Na internação, o sistema avisa se o paciente teve alta há pouco.'],
  ] },
  { versao: '2026-12-zzzzzzzzzzzzzzzz', data: 'dezembro de 2026', titulo: 'Comparar unidades', aba: 'comparaunidades', itens: [
    'Para quem tem mais de uma unidade: atendimentos, faltas, ocupação, satisfação, receita, caixa, glosa e estoque de cada uma, lado a lado e contra o mês anterior, com planilha.',
    'A tela aponta a unidade que está bem diferente das outras: mais faltas, agenda vazia, queda de atendimentos ou mais glosa.',
    'Indicadores, mapa de ocupação, pesquisa de satisfação e painel por área agora seguem a unidade escolhida no topo.',
  ] },
  { versao: '2026-12-zzzzzzzzzzzzzzz', data: 'dezembro de 2026', titulo: 'Estoque, caixa e faturamento por unidade', aba: 'estoqueunidades', itens: [
    'Para quem tem mais de uma unidade: cada uma com o seu estoque, mínimo, contagem, compras e livro de controlados. O atendimento consome da unidade onde acontece.',
    ['Material entre unidades', 'Peça, separe por lote e confira na chegada. O que faltou fica registrado com o motivo.'],
    'Caixa e faturamento mostram o total de cada unidade, e o lote TISS sai com o CNES e o CNPJ dela.',
  ] },
  { versao: '2026-12-zzzzzzzzzzzzzz', data: 'dezembro de 2026', titulo: 'Tabela de Valores', aba: 'precos', itens: [
    ['Todos os preços numa tela', 'Consultas, exames, cirurgias, infusões, pacotes, taxas, diárias e materiais, com os convênios ao lado e avisos de item sem preço, vencido ou abaixo do custo.'],
    ['Várias tabelas', 'Além da Particular, crie Social, Funcionários e outras. O paciente com tabela própria já é cobrado por ela.'],
    ['Reajuste e planilha', 'Simule o reajuste antes de aplicar, ou exporte, mude os preços e importe de volta. Agendamento já feito mantém o valor.'],
  ] },
  { versao: '2026-12-zzzzzzzzzzzzz', data: 'dezembro de 2026', titulo: 'Unidades', aba: 'unidades', itens: [
    'Várias unidades na mesma conta: paciente e prontuário únicos, com salas, leitos e agenda de cada uma. Fica em Configurações.',
    'Com mais de uma unidade, escolha no topo da tela qual você quer ver. O administrador define quem acessa cada uma.',
    'O paciente escolhe a unidade no WhatsApp, e as mensagens levam o endereço certo.',
  ] },
  { versao: '2026-12-zzzzzzzzzzzz', data: 'dezembro de 2026', titulo: 'Lotes recolhidos, reabilitação e equipe de enfermagem', aba: 'recolhimentos', itens: [
    'Lotes recolhidos: digite o lote do alerta e veja onde ele está e quem recebeu. O saldo sai do estoque, o lote fica barrado e cada paciente avisado é registrado. Fica em Farmácia.',
    'Reabilitação: fisioterapia, fonoaudiologia e terapia ocupacional, com metas, sessões e reavaliação. Avisa quem está faltando.',
    'Dimensionamento da enfermagem: o grau de cuidado de cada internado e se a escala das próximas 24 horas tem gente suficiente.',
  ] },
  { versao: '2026-12-zzzzzzzzzzz', data: 'dezembro de 2026', titulo: 'Preparo para cirurgia, custo por paciente e serviço social', aba: 'preparocirurgia', itens: [
    'Preparo para cirurgia: o que falta para cada cirurgia marcada, os remédios a suspender com a data da última dose e a folha de orientação para o paciente. O que está perto e incompleto aparece no Meu dia.',
    'Custo por paciente: quanto cada tratamento custou ao hospital, quanto rendeu e quanto já foi recebido, com planilha. Fica em Custos, para o faturamento.',
    'Serviço social: atendimentos da assistente social, encaminhamentos, retornos e pedidos de benefícios, com documentos e prazos.',
  ] },
  { versao: '2026-12-zzzzzzzzzz', data: 'dezembro de 2026', titulo: 'Resultados sem leitura, frascos e transferências', aba: 'resultadosler', itens: [
    'Resultados sem leitura: todo laudo, exame de laboratório e biópsia pronto fica na lista do médico que pediu até ele registrar que leu e a conduta. Fora do prazo, aparece no Meu dia.',
    'Aproveitamento de frascos: quantos frascos de quimioterapia abrir no dia, a sobra de cada um até vencer, o que foi poupado e o que foi descartado. A farmácia informa o tamanho e a validade.',
    'Transferência entre hospitais: pedidos de entrada e de saída, contatos, aceite, resumo clínico para imprimir, transporte e tempo de espera.',
  ] },
  { versao: '2026-12-zzzzzzzzz', data: 'dezembro de 2026', titulo: 'Ligação após a quimio, alto custo e dose realizada', aba: 'ligaquimio', itens: [
    'Ligação após a quimio: a lista de quem ligar entre 24 e 72 horas depois da infusão, com o roteiro de sintomas. Sinal de alarme vai para a fila de Sintomas.',
    'Medicamento de alto custo: pedidos à farmácia do Estado, ações judiciais, doações e programas de laboratório, com documentos, prazos, entregas e aviso 15 dias antes de faltar.',
    'Dose planejada e realizada: quanto da quimioterapia prevista cada paciente recebeu, e no tempo certo, com o motivo dos atrasos e das reduções.',
  ] },
  { versao: '2026-12-zzzzzzzz', data: 'dezembro de 2026', titulo: 'Sobrevida, regulação do SUS, cuidador e luto', aba: 'regulacao', itens: [
    'Regulação SUS: as solicitações do SISREG com prazo, agendamento, baixa e devolução da vaga, digitadas ou importadas da planilha. O Croft não se conecta ao SISREG.',
    'Sobrevida: curvas por estádio e por tumor a partir das fichas do registro de câncer, e a lista de quem está sem contato há mais de um ano.',
    'Cuidador: dez perguntas medem a sobrecarga de quem cuida. Sobrecarga alta, risco ou pedido de ajuda vão para a revisão da equipe.',
    'Luto: depois do óbito, os contatos com a família ficam marcados até um ano. Quem liga é a equipe, nenhuma mensagem sai sozinha.',
  ] },
  { versao: '2026-12-zzzzzzz', data: 'dezembro de 2026', titulo: 'Falta automática, recurso de negativa e qualidade de vida', aba: 'semdesfecho', itens: [
    'Passou o dia e o paciente não veio: o agendamento vira falta sozinho. Quem tem senha, evolução ou outro sinal de que veio não é marcado.',
    'Atendimentos sem desfecho: a lista dos dias passados em aberto, para marcar realizado ou falta de uma vez. A falta errada pode ser corrigida.',
    'Recurso de negativa: quando o convênio nega a autorização, monte, envie e acompanhe o recurso. O sistema avisa se o prazo ameaça o tratamento.',
    'Qualidade de vida: o paciente responde no portal ou no consultório, e o prontuário mostra a curva. A equipe é avisada quando piora.',
  ] },
  { versao: '2026-12-zzzzzz', data: 'dezembro de 2026', titulo: 'Paciente pelo CPF ou nome, atualizar sem aviso', aba: 'prontuario', itens: [
    'Os campos de paciente mostram o nome da pessoa, com o CPF e o prontuário logo abaixo. Procure pelo CPF ou pelo nome completo; o prontuário também é aceito.',
    'A busca pelo nome ignora acentos e aceita só algumas palavras (ex.: primeiro e último nome).',
    'Atualizar a página não abre mais o aviso "Sair do site?": o que foi digitado volta sozinho.',
    'Prontuário Eletrônico e Consultório Médico abrem na mesma guia pelo menu.',
    'Consulta de outro dia que ficou "em atendimento" sai dos próximos e aparece em "Falta concluir".',
  ] },
  { versao: '2026-12-zzzzz', data: 'dezembro de 2026', titulo: 'Prontuário em abas, resumo do paciente e agenda mais compacta', aba: 'prontuario', itens: [
    'Prontuário: a faixa do paciente fica fixa com foto, alergias e alertas, e o conteúdo foi dividido em abas. Resumo, evoluções, tratamento, exames, estadiamento, navegação, cuidados, linha do tempo e anexos.',
    'Evoluções: filtre por texto, tipo ou profissional e imprima só as que aparecem na tela.',
    'Agenda: clique no nome do paciente para ver o resumo dele ao lado, sem sair da grade. A legenda mostra quantos há em cada situação e filtra ao clicar.',
    'Médicos do dia: cada cartão traz os próximos horários livres e quantos são encaixe, retorno e prioridade.',
    'Pacientes: busque só pela data de nascimento e confira o nome da mãe na lista.',
    'CPF: aparece mascarado no resumo, na ficha e no prontuário. Recepção, faturamento e administração podem mostrar.',
  ] },
  { versao: '2026-12-zzzz', data: 'dezembro de 2026', titulo: 'Mensagens do portal, simulador de agenda e descrição cirúrgica', aba: 'mensagensportal', itens: [
    'Mensagens do portal: o paciente escreve a dúvida no portal e ela cai numa fila com prazo, responsável e respostas prontas. O WhatsApp avisa quando a equipe responde.',
    'Simulador de agenda: veja as vagas e os pacientes afetados antes de abrir um turno, marcar férias ou mudar a duração da consulta. Nada muda até você confirmar.',
    'Descrição cirúrgica: o relato do cirurgião com modelos por procedimento, texto que não muda depois de emitido e código para conferência.',
    'Implantes e recolhimento: lote e série de cada implante, com busca e planilha dos pacientes quando um lote é recolhido.',
  ] },
  { versao: '2026-12-zzz', data: 'dezembro de 2026', titulo: 'Checagem pela pulseira, feridas e estomias e produção por profissional', aba: 'beiraleito', itens: [
    'Checagem pela pulseira: leia a pulseira e a etiqueta da medicação ou da bolsa de quimioterapia, com o celular ou o leitor. Paciente, item ou horário errado não passa.',
    'Aprazamento: imprima as etiquetas do dia, uma por dose, com código de barras. A etiqueta da bolsa manipulada também ganhou o código.',
    'Feridas e estomias: medidas, foto, curativo, material do estoque, próxima troca e gráfico da cicatrização. A troca atrasada aparece no Meu dia.',
    'Produção por profissional: atendimentos, faltas, tempo, receita e repasse do mês, comparados com o mês anterior.',
  ] },
  { versao: '2026-12-zzy', data: 'dezembro de 2026', titulo: 'Fichas por especialidade, livro de controlados e previsão de compra', aba: 'consultorio', itens: [
    'Fichas por especialidade: o administrador monta os campos; o médico preenche no Consultório ou no Prontuário e os números viram gráfico entre as consultas.',
    'Medicamentos controlados: livro da Portaria 344 escrito pelo próprio estoque, com saldo por lote, perdas, conferência por outra pessoa e impressão.',
    'Compras: a sugestão agora usa o consumo médio, a agenda, o prazo do fornecedor e a validade, e diz até quando pedir.',
    'No recebimento de um medicamento controlado, o lote, a validade e a nota fiscal passam a ser obrigatórios.',
  ] },
  { versao: '2026-12-zzx', data: 'dezembro de 2026', titulo: 'Login em duas etapas, cópia de segurança e plano para queda de internet', aba: 'contingencia', itens: [
    'Login em duas etapas (Minha conta): depois da senha, um código do aplicativo autenticador do celular. O hospital pode exigir da administração ou de todos.',
    'Cópia de segurança (administração): um arquivo cifrado com todos os dados do hospital, para guardar fora do sistema, com teste de que ele abre.',
    'Contingência: o pacote do dia com a agenda, os contatos, as alergias e fichas em branco, para trabalhar sem internet.',
    'Quando o sistema voltar, lance de uma vez quem foi atendido e quem faltou.',
  ] },
  { versao: '2026-12-zzw', data: 'dezembro de 2026', titulo: 'Acessos ao prontuário, importação por planilha e médicos encaminhadores', aba: 'encaminhadores', itens: [
    'Ao abrir o prontuário de um paciente sem atendimento recente, o sistema pede o motivo. Ele fica registrado e vale por 12 horas.',
    'Acessos ao prontuário (administração): quem abriu, quando e com qual vínculo, com avisos do que foge do padrão.',
    'Importar por planilha (administração): pacientes e agenda de outro sistema, em Excel ou CSV, conferidos antes de gravar.',
    'Médicos encaminhadores: quem encaminha pacientes, quantos vieram por cada um e a carta de retorno sobre o atendimento.',
  ] },
  { versao: '2026-12-zzv', data: 'dezembro de 2026', titulo: 'Reabrir turno de caixa e baixa retroativa', aba: 'tesouraria', itens: [
    'Caixa: o administrador reabre um turno fechado ou conferido, com motivo; o operador corrige, conta e fecha de novo. A contagem anterior fica guardada.',
    'Financeiro: o administrador dá baixa num pagamento particular recebido em outro dia, com a data certa e o motivo, e pode desfazer se errar.',
  ] },
  { versao: '2026-12-zzu', data: 'dezembro de 2026', titulo: 'Ações em lote, repetir agendamento, transferência entre caixas e central de ajuda', aba: 'novo', itens: [
    'Agenda do médico: selecione vários pacientes e confirme, registre falta ou cancele de uma vez.',
    'Repetir em outros dias, no menu Ações: copia o agendamento por semana, quinzena, mês ou nas datas escolhidas, com os horários livres antes de marcar.',
    'Caixa: transfira dinheiro para outro caixa aberto; o valor só muda de gaveta quando o outro operador confirma.',
    'Ajuda e suporte, no menu do usuário: ajuda da tela, novidades, tour, atalhos, relatos e chamados num lugar só, com a resposta aos seus relatos.',
  ] },
  { versao: '2026-12-zzt', data: 'dezembro de 2026', titulo: 'Agenda da semana, legendas, caixa por período e consultório', aba: 'agendasemana', itens: [
    'Agenda da semana: vários profissionais lado a lado, com livres e agendados.',
    'Na agenda do médico: filtro por paciente, situação, turno e legenda, ordem de chegada e tempo de espera.',
    'Legendas da agenda: marcas do hospital em cores, postas pelo menu Ações.',
    'Caixa por período: recebimentos por forma, profissional e operador, sangrias e turnos (faturamento e administração).',
    'Consultório Médico: chamar o paciente pela própria tela, tempo de atendimento e atendimentos finalizados do dia.',
  ] },
  { versao: '2026-12-zzs', data: 'dezembro de 2026', titulo: '"Sem lembretes" passa a valer de verdade', aba: 'pacientes', itens: [
    'Quem pediu para não receber lembretes deixa de recebê-los. O aviso de que a vaga será liberada continua saindo.',
    'No lembrete do dia, esse paciente aparece como "pediu sem lembretes": confirme por telefone.',
  ] },
  { versao: '2026-12-zzr', data: 'dezembro de 2026', titulo: 'Prontuário e consultório em nova guia, portal nos lembretes', aba: 'prontuario', itens: [
    'Prontuário Eletrônico, Consultório Médico e os documentos do paciente abrem em outra guia do navegador, sem perder a tela em uso. Se o navegador bloquear, permita janelas pop-up para o Croft.',
    'Os lembretes automáticos do WhatsApp levam o link do portal do paciente.',
  ] },
  { versao: '2026-12-zzq', data: 'dezembro de 2026', titulo: 'Portal do paciente em cada agendamento', aba: 'novo', itens: [
    'O detalhe do agendamento mostra o link do portal do paciente, com botão para copiar.',
    'A mensagem do WhatsApp leva o link do portal, a hora de chegada, os documentos e como remarcar.',
  ] },
  { versao: '2026-12-zzp', data: 'dezembro de 2026', titulo: 'Visual novo do sistema', aba: 'novo', itens: [
    'A busca, os alertas do dia (sino) e a sua conta agora ficam na barra de cima. O botão ao lado do nome Croft recolhe o menu.',
    'Na Agenda, os filtros ficam à vista ao rolar, e a grade marca encaixe, retorno e prioridade por idade.',
    'Nas listas longas, o título das colunas acompanha a rolagem.',
  ] },
  { versao: '2026-12-zzo', data: 'dezembro de 2026', titulo: 'Anestesia e recuperação', aba: 'anestesia', itens: [
    'No Centro Cirúrgico, a tela Anestesia e recuperação reúne a avaliação pré-anestésica, a ficha da anestesia e a escala de Aldrete.',
    'Quando a cirurgia tem ficha de anestesia, ela só é concluída depois da alta da recuperação.',
  ] },
  { versao: '2026-12-zzn', data: 'dezembro de 2026', titulo: 'Quimioterapia oral', aba: 'quimiooral', itens: [
    'Em Oncologia, a tela Quimioterapia oral controla o comprimido que o paciente leva para casa: entrega por ciclo, contagem da sobra na volta e adesão.',
    'As ligações dos dias 3 e 10 aparecem numa lista. Sintoma grave trava a próxima entrega até a avaliação do médico.',
  ] },
  { versao: '2026-12-zzm', data: 'dezembro de 2026', titulo: 'Alergia e interação na hora de prescrever', aba: 'segprescricao', itens: [
    'A receita e a prescrição de horário conferem as alergias do prontuário, o que o paciente já usa e as interações. Alerta grave pede justificativa, que fica registrada e aparece para a enfermagem.',
    'Farmácia: a tela Alergias e interações traz uma lista inicial para revisar. Cada regra só vale depois de validada.',
  ] },
  { versao: '2026-12-zzl', data: 'dezembro de 2026', titulo: 'Ditado funcionando e documentos com o paciente aberto', itens: [
    'Ditado por voz: o microfone estava bloqueado pelo próprio sistema em todas as telas. Agora o texto aparece enquanto você fala; na primeira vez, permita o microfone no navegador.',
    'No prontuário e no Consultório, atestado, receita, pedido de exames, encaminhamento, relatório e sumário abrem já com o paciente, e um botão volta ao prontuário.',
    'Atendimentos anteriores mostram só o que foi realizado: agendados, cancelados, remarcados e faltas ficam de fora.',
  ] },
  { versao: '2026-12-zzk', data: 'dezembro de 2026', titulo: 'Datas certas também à noite', itens: [
    'Das 21h à meia-noite, prazos, vencimentos e idade agora seguem o dia do hospital: a receita não aparece mais vencida antes da hora, e a resposta da ouvidoria no último dia conta como no prazo.',
    'NFS-e cancelada na última noite do mês fica no mês certo do resumo e do livro.',
  ] },
  { versao: '2026-12-zzj', data: 'dezembro de 2026', titulo: 'Ditado, campo de evolução, portal permanente e calendário retroativo', itens: [
    'Ditado por voz: o que você fala aparece no campo em tempo real e, se algo der errado (microfone bloqueado, sem internet), um aviso explica o motivo. Continua desligado até você ligar.',
    'Campo de evolução cresce sozinho conforme você escreve — nada de texto espremido ou cortado.',
    'Portal do paciente: o link não vence mais para quem usa (renova a cada acesso e a cada novo agendamento; só expira após 1 ano sem uso) e já sai no comprovante, no ato do agendamento.',
    'Visual mais caprichado no portal, no comprovante e na evolução do prontuário (SOAP com marcadores S/O/A/P).',
    'No calendário do novo agendamento dá para voltar meses anteriores e consultar os atendimentos passados (marcar no passado continua bloqueado).',
  ] },
  { versao: '2026-12-zzi', data: 'dezembro de 2026', titulo: 'Consultório Médico com área própria e duas linhas do tempo no prontuário', aba: 'consultorio', itens: [
    'Consultório Médico agora é uma tela só sua, separada do PEP: a fila do consultório abre a ficha num clique, com resumo clínico, sinais vitais, evolução SOAP, os documentos (atestado, receita, pedido de exames, encaminhamento, relatório, sumário) e o botão de concluir o atendimento.',
    'Prontuário Eletrônico: a linha do tempo virou duas — "Atendimentos agendados" (o que ainda vai acontecer) e "Atendimentos anteriores" (todo o histórico já ocorrido). As duas também aparecem, compactas, no Consultório.',
  ] },
  { versao: '2026-12-zzh', data: 'dezembro de 2026', titulo: 'Estoque e radioterapia: contagem/inventário e time-out de posicionamento', itens: [
    'Estoque: contagem de inventário cíclico — abra por categoria ou geral, conte os lotes e feche para acertar o saldo; cada lote divergente ganha um movimento de ajuste e a contagem registra a acurácia (% de lotes certos).',
    'Radioterapia: time-out diário de posicionamento por fração (paciente, região/lateralidade, plano, imobilização, imagem IGRT e dose no console); a sessão só é concluída com o time-out conforme.',
  ] },
  { versao: '2026-12-zzg', data: 'dezembro de 2026', titulo: 'Farmácia, imagem, enfermagem e portal: devolução de bolsa, nota técnica, acesso venoso e resultados', itens: [
    'Quimioterapia: devolva à farmácia a bolsa liberada que não foi administrada (atendimento cancelado, dose suspensa), com motivo; reaproveite se ainda estiver na estabilidade, ou descarte.',
    'Imagem: o técnico anexa ao exame realizado uma nota técnica (limitação técnica, incidência extra, contraste e volume, intercorrência) que o radiologista vê no laudo; é imutável e auditada.',
    'Enfermagem: nova tela "Acesso venoso periférico" — punção (sítio, calibre, tentativas), troca programada de 96 h, avaliação por turno pela escala de flebite (VIP) e retirada com motivo.',
    'Portal do paciente: os resultados de laboratório liberados aparecem para o próprio paciente, com valor, referência e sinalização do que está alterado.',
  ] },
  { versao: '2026-12-zzf', data: 'dezembro de 2026', titulo: 'Laboratório: da coleta à liberação com mais segurança', aba: 'laboratorio', itens: [
    'Rejeição de amostra e recoleta: rejeite a amostra imprópria (hemólise, coágulo, volume, identificação) com motivo; o pedido volta para nova coleta, com histórico.',
    'Etiqueta de tubo e mapa de coleta: imprima a etiqueta por tubo (código da amostra em barras) e o mapa de quem coletar no posto, com os tubos.',
    'Delta check: avisa quando o resultado varia muito do anterior do paciente; a liberação só sai depois de conferir a variação.',
    'Soroteca: guarde a amostra após o laudo com local e prazo, veja as vencidas e registre o descarte com motivo.',
  ] },
  { versao: '2026-12-zze', data: 'dezembro de 2026', titulo: 'Consultório Médico ágil: chamar e abrir a ficha num passo', itens: [
    'Painel de chamada › Iniciar atendimento: ao iniciar, a ficha completa do paciente abre na hora (prontuário já carregado), sem digitar nada.',
    'Linha em atendimento › Abrir ficha: reabra a ficha do paciente a qualquer momento, direto da fila.',
  ] },
  { versao: '2026-12-zzd', data: 'dezembro de 2026', titulo: 'Faturamento e cobrança: pagamento misto, PIX, acordo, reembolso e reapresentação', itens: [
    'Caixa › Receber: escolha "Misto" para quitar um atendimento com mais de uma forma numa só vez (ex.: parte no PIX, parte em dinheiro, parte no cartão) — a soma precisa bater com o valor.',
    'Caixa › Reembolsar paciente (admin): devolve pelo caixa o saldo que o paciente tem a receber (sobra de adiantamento ou pagamento a maior), com motivo; o dinheiro sai do seu turno.',
    'Cobrança › PIX de cobrança: cadastre a chave PIX do hospital e o lembrete do WhatsApp passa a trazer o copia-e-cola (BR Code) já com o valor da dívida. Gratuito, sem gateway.',
    'Cobrança › acordo de parcelamento: negocie a dívida particular em parcelas com vencimento; enquanto o acordo está em dia, o paciente fica fora da régua. Registre a baixa de cada parcela ou cancele o acordo.',
    'Glosas › Reapresentar: quando a operadora mantém a glosa, abra a reapresentação do valor glosado (com prazo), acompanhe as pendentes e, ao gerar o novo lote TISS, informe o número.',
  ] },
  { versao: '2026-12-zzc', data: 'dezembro de 2026', titulo: 'WhatsApp: pesquisa de satisfação e lembrete escalonado', itens: [
    'Configurações › Agenda › Pesquisa por WhatsApp (NPS): algumas horas depois do atendimento realizado, o paciente recebe pelo WhatsApp o convite da pesquisa (0 a 10) — só quem consentiu. A nota responde pelo próprio WhatsApp e entra no NPS do mês (SAC/Ouvidoria).',
    'Configurações › Agenda › Lembrete escalonado: escolha as horas de antecedência de cada lembrete de consulta/exame (ex.: 72 e 24 = três dias antes e um dia antes), em vez do padrão do hospital.',
  ] },
  { versao: '2026-12-zzb', data: 'dezembro de 2026', titulo: 'Laudo de exame no portal', itens: [
    'Gestão de Laudos: nova tela Laudo no portal — anexe o PDF do laudo a um exame já liberado e sem achado crítico; ligue ou desligue a disponibilidade e retire o arquivo quando precisar.',
    'Portal do paciente: em Atendimentos e laudos, o paciente baixa o PDF do laudo quando está no portal (achado crítico nunca: o médico comunica antes).',

  ] },
  { versao: '2026-12-zza', data: 'dezembro de 2026', titulo: 'Paciente atualiza o contato pelo portal', itens: [
    'Portal do paciente: "Meus dados de contato" — ele atualiza WhatsApp, e-mail, 2º telefone, endereço e contato de emergência. Nada muda no cadastro na hora: vira uma solicitação.',
    'Paciente (Atualizações do portal): a recepção confere cada solicitação e aplica no cadastro ou recusa com um motivo; o paciente pode reenviar depois. Tudo auditado.',
  ] },
  { versao: '2026-12-zz', data: 'dezembro de 2026', titulo: 'Sumário de alta verificável', itens: [
    'Consultório Médico: nova tela Sumários de alta — motivo, diagnósticos, evolução, procedimentos, medicações na alta, orientações e retorno, em nome do médico do atendimento.',
    'O texto não muda depois de emitido (congelado por hash) e tem código de verificação: quem recebe confere em /verificar (o período e o médico aparecem; os diagnósticos, as medicações e o texto, não).',
    'O paciente vê e imprime os seus sumários pelo portal.',
  ] },
  { versao: '2026-12-zy', data: 'dezembro de 2026', titulo: 'Prontuário: modelos de evolução e gráfico de sinais vitais', itens: [
    'Evolução (SOAP): além dos modelos fixos, agora o hospital cadastra os seus próprios textos padrão (botão Modelos no prontuário).',
    'Prontuário: nova seção Sinais vitais, com o último valor e a tendência (gráfico) de temperatura, FC, FR, PA, SpO₂, dor e peso.',
  ] },
  { versao: '2026-12-zx', data: 'dezembro de 2026', titulo: 'Telas próprias de Infusão, Exames e Farmácia', itens: [
    'Central de Infusão: tela própria com o mapa das poltronas em uso no dia (protocolo, status e validação da farmácia), em vez de abrir a Agenda.',
    'Exames (Imagem e Análises Clínicas): worklist do dia por situação, com sala e equipamento.',
    'Farmácia: fila das infusões pendentes de validação farmacêutica, com alertas de estoque e o botão Validar na própria tela.',
  ] },
  { versao: '2026-12-zw', data: 'dezembro de 2026', titulo: 'Menu reorganizado e DRE comparativa', itens: [
    '"Recepção e Internação" virou "Paciente" e ficou só com o cadastro e o que é do paciente.',
    'Novo item "Recepção" reúne a operação do balcão: guichês, senhas, permanência, passagem de turno e produtividade.',
    'A grade (grade da agenda, quadro de horários, fechamento do dia e grades ociosas) foi para a Agenda.',
    'A Fila de Espera reúne agora prioridades, não chegaram, avisos e desistências.',
    'Contabilidade: a DRE agora compara o mês com o mês anterior, mostrando a variação em R$ e %.',
    'Indicadores Hospitalares: além da ocupação de leitos, agora a permanência média (TMP) e o giro (altas por leito).',
    'Controle de Infecção (CCIH): densidade de IRAS e de infecção de cateter por 1000 pacientes-dia, além da contagem.',
    'Manutenção: indicadores de desempenho — tempo médio de reparo (MTTR), parada média, % de preventivas e OS abertas.',
    'Agência Transfusional: taxa de reação transfusional e taxa de descarte de bolsas (hemovigilância), além das contagens.',
    'Controle de Infecção (CCIH): densidade de uso de antimicrobianos por 1000 pacientes-dia e taxa de reprovação (stewardship).',
    'Relatórios: novo CSV de cancelamentos do período, com o motivo, para análise e busca ativa.',
  ] },
  { versao: '2026-12-zv', data: 'dezembro de 2026', titulo: 'Caixa e repasse: adiantamento, orçamento avulso e painéis', itens: [
    'Adiantamento do paciente: ele paga adiantado no caixa e fica com saldo; depois o saldo abate uma conta particular em aberto, sem cobrar de novo.',
    'Orçamento avulso: orçamento rápido para quem ainda não é paciente; editável enquanto aberto, com impressão e atalho para agendar.',
    'Repasse por eixo: o repasse médico da competência por forma de recebimento (crédito/cartão), por profissional e por convênio.',
    'Painel por área: os números-chave de agendamentos, assistência, exames e repasse num só lugar.',
  ] },
  { versao: '2026-12-zu', data: 'dezembro de 2026', titulo: 'Encaixe é uma vaga a mais', itens: [
    'O encaixe entra na grade como um horário extra e não assume mais nem cobre o agendamento que já estava no horário.',
  ] },
  { versao: '2026-12-zt', data: 'dezembro de 2026', titulo: 'Agenda, Consultório Médico, PEP e comprovante', itens: [
    'Na agenda, trocar a data mostra os médicos daquele dia (não abre mais a agenda do médico aberto antes).',
    '"Próximos horários livres" agora traz uma vaga por dia e por médico.',
    'Consultório Médico abre o Prontuário Eletrônico, com os documentos do médico ao lado.',
    'PEP com resumo clínico no topo, atalhos para emitir documentos e modelos de evolução (digite menos).',
    'Comprovante de agendamento com QR de verificação, "Local e como chegar" e o preparo do exame.',
  ] },
  { versao: '2026-12-zs', data: 'dezembro de 2026', titulo: 'Bloqueios, cotas e feriados da agenda', itens: [
    'Bloqueio recorrente: repita o bloqueio nos dias da semana (ex.: toda terça de manhã) num período, de uma vez.',
    'Ao bloquear, dá para mandar os agendamentos afetados direto para a Remarcação em lote.',
    'Cota de retorno: reserve vagas do médico para retornos, ao lado da reserva de 1ª consulta.',
    'Feriados locais: cadastre feriados municipais, estaduais ou do hospital (data única ou todo ano) e bloqueie num clique.',
  ] },
  { versao: '2026-12-zr', data: 'dezembro de 2026', titulo: 'Novo agendamento mais rápido', itens: [
    'Ao escolher a especialidade (ou digitar o médico, o exame ou o protocolo), a busca já roda sozinha e o calendário pinta todos os dias com vaga.',
    'Clicar num dia mostra só a lista de médicos; a agenda do médico abre quando você clica nele.',
    'A tela se adapta ao tipo (consulta, exame, cirurgia, medicação): os campos e os atalhos mudam conforme o caso.',
    'As ações do paciente (ficha, histórico, trocar) viraram ícones, mais à mão.',
  ] },
  { versao: '2026-12-zq', data: 'dezembro de 2026', titulo: 'Grade: fila avisada, equipamentos e quadro do mês', itens: [
    'Ao abrir uma grade ou um dia extra, quem está na fila de espera por aquele médico, especialidade ou exame é avisado dos novos horários (dá para desmarcar na hora de abrir).',
    'A ocupação agora mostra também os equipamentos, não só os médicos.',
    'Quadro de horários: a escala do mês por especialidade, para imprimir e afixar.',
    'Painel de grades ociosas: médicos e equipamentos com agenda pouco preenchida, para remanejar ou divulgar.',
  ] },
  { versao: '2026-12-zp', data: 'dezembro de 2026', titulo: 'Agora somos Croft', itens: [
    'O sistema passa a se chamar Croft. É só o nome e a marca: telas, acessos e dados continuam os mesmos.',
  ] },
  { versao: '2026-12-zo', data: 'dezembro de 2026', titulo: 'Papel de Suporte', itens: [
    'Novo papel Suporte: acesso amplo (como o admin), para quem dá suporte ao hospital resolver qualquer coisa.',
    'Sempre auditável: toda ação do suporte entra na auditoria marcada como (suporte), e nada pode ser apagado.',
    'Na Auditoria, o filtro "Só ações do suporte" lista tudo o que o suporte fez.',
  ] },
  { versao: '2026-12-zn', data: 'dezembro de 2026', titulo: 'Grade quinzenal, de equipamento e histórico', itens: [
    'Grade quinzenal: o bloco vale a cada 2, 3 ou 4 semanas, com as próximas datas na prévia.',
    'Quem ficou fora da grade vai, num clique, para a Remarcação em lote.',
    'Histórico da grade: quem abriu, alterou, encerrou ou copiou, e o que mudou.',
    'Grade de equipamento: o admin abre os horários dos exames sem médico (tomógrafo, ultrassom) no mesmo assistente.',
  ] },
  { versao: '2026-12-zm', data: 'dezembro de 2026', titulo: 'Grade: pausa, dia extra, teleconsulta e ocupação', itens: [
    'Abra a grade com pausa (manhã e tarde) de uma vez só.',
    'Dia extra: um dia avulso para um médico, sem mexer na grade da semana.',
    'Teleconsulta na grade: a consulta marcada no bloco já sai com o link de vídeo; a busca e o portal mostram "por vídeo".',
    'Ocupação por médico nas próximas 4 semanas: lotada, equilibrada ou ociosa, com a primeira vaga.',
  ] },
  { versao: '2026-12-zl', data: 'dezembro de 2026', titulo: 'Grade dos médicos, fechamento do dia e remarcar pelo portal', itens: [
    'Grade dos médicos: abra os dias e horários com prévia, copie de outro médico, ajuste ou encerre; quem ficar fora aparece para remarcar.',
    'Secretária por médico: o admin vincula um usuário da recepção à grade dos médicos que ele cuida.',
    'Fechamento do dia: as faltas de quem não chegou marcadas de uma vez, com a oferta de remarcar pelo WhatsApp.',
    'Pronto para chamar: a fila mostra o que trava o atendimento (guia, carteirinha, documento, débito, preparo, termo).',
    'No portal, o paciente remarca o próprio horário e escolhe um novo horário para a falta.',
  ] },
  { versao: '2026-12-zk', data: 'dezembro de 2026', titulo: 'Chamada assistida, presença dos médicos e balcão', itens: [
    'Senha pelo WhatsApp com o link para acompanhar a vez (ligar nos Avisos da fila).',
    'Chamada assistida: a senha marcada avisa a recepção para buscar o paciente pessoalmente.',
    'Volta à sala: quem saiu para exame volta com a mesma senha, na frente da fila.',
    'Desistências da fila com motivo e taxa; espera dos prioritários x demais (Lei 10.048).',
    'Presença dos médicos (chegada, saída e atraso) e atendimentos de balcão por tipo e hora.',
  ] },
  { versao: '2026-12-zj', data: 'dezembro de 2026', titulo: 'Remarcar pela agenda e desfazer engano', itens: [
    'Remarcar direto no agendamento: os próximos horários livres do mesmo médico (ou de qualquer um), com filtro de data e período.',
    'A janela de detalhes do agendamento traz todas as ações: confirmar, chegada, remarcar, falta e cancelar.',
    'Falta e cancelamento podem ser reagendados, ligados ao original.',
    'Falta ou check-in marcados por engano podem ser desfeitos no mesmo dia, com motivo.',
  ] },
  { versao: '2026-12-zi', data: 'dezembro de 2026', titulo: 'Fila do caixa, pausa do guichê e senha no celular', itens: [
    'Encerrar a fila do dia (senhas não atendidas) e ausente automático depois de N chamadas.',
    'Senha no celular: o QR da senha impressa mostra a posição e a espera, sem login; a TV pode mostrar a espera estimada por sala.',
    'Pausa do guichê com motivo e recados da recepção ao consultório, com leitura e resposta.',
    'Fila do caixa: quem terminou o atendimento e tem conta em aberto, chamado na TV pelo caixa; escala dos guichês por turno.',
  ] },
  { versao: '2026-12-zh', data: 'dezembro de 2026', titulo: 'Passagem de turno, aviso de vez e cortesias', itens: [
    'Fila: trocar a senha de sala, posição e espera estimada na senha impressa e aviso de vez pelo WhatsApp quando faltam poucas senhas.',
    'Avisos do hospital no letreiro das TVs da recepção, com início e fim.',
    'Passagem de turno da recepção com recados, a situação da fila e a ciência de quem assume.',
    'Pendências de amanhã: o que pode travar a chegada (confirmação, cadastro, carteirinha, guia, documentos, débito).',
    'Cortesia de atendimento particular com aprovação do administrador; relatório de faltas por dia e hora.',
  ] },
  { versao: '2026-12-zg', data: 'dezembro de 2026', titulo: 'Guichês, ligações e o cadastro conferido', itens: [
    'Guichês da recepção (opcional): a senha passa pelo guichê, que chama na TV, e só depois vai para a fila da sala.',
    'Ligações recebidas com motivo e desfecho, modelos de mensagem com variáveis e a lista de pacientes que não chegaram.',
    'Mapa de salas do dia para imprimir e documentos do atendimento conferidos na chegada.',
    'Ficha do paciente: histórico do cadastro campo a campo, contato conferido e agendamento só pela equipe (o bot e o portal não marcam).',
    'Relatórios de tempo de permanência e de espera por dia da semana e hora.',
  ] },
  { versao: '2026-12-zf', data: 'dezembro de 2026', titulo: 'Fila com voz, chegada sem agendamento e cadastro do estrangeiro', itens: [
    'A TV do painel pode falar a senha e a sala; senha impressa (com 2ª via) e destaque de espera longa na fila e no Início.',
    'Chegou sem agendamento: em Novo agendamento, um botão faz o encaixe de agora e já gera a senha.',
    'Cadastro: paciente estrangeiro (passaporte ou RNE), origem do paciente com relatório e data de adesão ao plano para as carências do convênio.',
    'Atraso do médico na TV, no portal e com aviso pronto para o WhatsApp; kit da primeira consulta; pesquisa de satisfação no totem.',
  ] },
  { versao: '2026-12-ze', data: 'dezembro de 2026', titulo: 'Totem, impressos da recepção e contato do paciente', itens: [
    'Totem de autoatendimento: o paciente digita o CPF (ou lê o QR do cartão) e a data de nascimento e pega a senha sozinho.',
    'Ficha de atendimento, cartão do paciente com QR e agenda do médico para imprimir.',
    'Na ficha: preferências de contato (com "não quero lembretes"), comunicações enviadas e termos assinados.',
    'Novas telas: carteirinhas a vencer, aniversariantes, cadastros duplicados e qualidade do cadastro (admin).',
  ] },
  { versao: '2026-12-zd', data: 'dezembro de 2026', titulo: 'Ficha completa, encaixe na grade e pré-cadastro', itens: [
    'Encaixe: escolha o médico e o dia no calendário e informe só o horário; ele entra na grade como uma vaga a mais.',
    'Ficha do paciente com foto, alertas (intérprete, risco de queda…), documentos digitalizados, linha do tempo e responsáveis.',
    'Pulseira e etiquetas com código de barras, conferência de elegibilidade do convênio e unificação de cadastros duplicados (admin).',
    'Pré-cadastro por link: o paciente preenche, a recepção confere.',
    'Novas telas: Cadastros incompletos e Produtividade da recepção. Atalhos de teclado: aperte ? para ver.',
  ] },
  { versao: '2026-12-zc', data: 'dezembro de 2026', titulo: 'Início, atalhos e paciente', itens: [
    'O Início abre nos módulos, com os alertas do dia numa faixa; o Meu dia ganhou tela própria.',
    'Cada tela tem um painel de Atalhos à direita, recolhível, com as telas da área e as pendências.',
    'Cadastro completo do paciente (nome da mãe, raça/cor, endereço pelo CEP, contato de emergência), com aviso de cadastro duplicado.',
    'Nova Ficha do paciente: alergias e pendências em destaque, e abas Dados, Agendamentos, Documentos e Financeiro.',
    'No Novo agendamento: cadastro rápido, próximos horários livres, resumo antes de confirmar e a mensagem pronta para o WhatsApp.',
    'Histórico com período, linha do tempo e impressão; aviso de paciente que falta muito.',
  ] },
  { versao: '2026-12-zb', data: 'dezembro de 2026', titulo: 'Celular, diálogos e teclado', itens: [
    'No celular, os títulos dos blocos recolhíveis, os links de navegação e o indicador de painel ficaram com área de toque de pelo menos 24 px.',
    'Os diálogos (agendar, confirmar, novo cadastro…) agora são anunciados pelo título no leitor de tela.',
  ] },
  { versao: '2026-12-za', data: 'dezembro de 2026', titulo: '"Realizado" só a partir do dia do atendimento', itens: [
    'Marcar "Realizado" num agendamento de outro dia, à frente, agora é recusado com aviso: antes, o horário voltava a ser oferecido para outro paciente.',
    'No próprio dia vale antes da hora marcada (consulta adiantada). Falta e cancelamento seguem como antes.',
  ] },
  { versao: '2026-12-z', data: 'dezembro de 2026', titulo: 'Acessibilidade em todas as telas e o menu Ações da agenda', itens: [
    'Filtros sem nome (situação, data, período, convênio…) agora são anunciados pelo leitor de tela em todas as telas.',
    'Cor de destaque mais escura no tema claro: links, títulos de grupo e ordenação de tabelas ficaram legíveis (WCAG AA).',
    'Grade do médico: o menu Ações não fica mais escondido atrás das linhas de baixo (Falta e Cancelar voltaram a aparecer).',
  ] },
  { versao: '2026-12-y', data: 'dezembro de 2026', titulo: 'Agenda mais legível e telas que não se confundem', itens: [
    'Novo agendamento com contraste de cores dentro da norma (WCAG AA) nos temas claro e escuro: calendário, abas, situação e horários passados.',
    '"Médicos que atendem no dia" não some mais quando a tela é redesenhada durante a busca.',
    'Patologia, Pré-consulta, Credenciamento e Limites clínicos voltaram a usar os próprios campos (antes liam campos de outras telas).',
  ] },
  { versao: '2026-12-x', data: 'dezembro de 2026', titulo: 'Agenda do médico cabe na tela e no celular', itens: [
    'A grade do médico não precisa mais de rolagem lateral: idade, prontuário e convênio aparecem embaixo do nome do paciente.',
    'No celular, cada horário vira um bloco com hora, situação, paciente, serviço e ações.',
    'O campo Prontuário do cadastro do paciente voltou a ser só o prontuário dele (não abre a busca de pacientes).',
  ] },
  { versao: '2026-12-w', data: 'dezembro de 2026', titulo: 'Paciente por CPF ou nome e filtros mais simples', itens: [
    'Em todo o sistema, o paciente é procurado pelo CPF ou pelo nome: os campos que pediam o prontuário mostram a lista e preenchem sozinhos.',
    'Novo agendamento: o paciente aparece ao digitar o CPF (sem Enter); o médico é digitado pelo nome; saiu o filtro "Tipo de consulta".',
    'Encaixe e Jornada multidisciplinar viraram botões com ícone; a tabela das agendas saiu (os médicos do dia abrem a agenda).',
  ] },
  { versao: '2026-12-v', data: 'dezembro de 2026', titulo: 'Agenda do médico em grade', itens: [
    'Os médicos do dia viraram faixas compactas (nome, especialidade, sala, vagas, livres, ocupadas e bloqueadas); o clique abre a agenda dele.',
    'A agenda do médico mostra todos os horários do dia numa grade: hora, situação, paciente, idade e prontuário, serviço e duração, convênio e plano.',
    'Livre com vaga: "Agendar". Ocupado: "Ver detalhes" e o menu "Ações" (confirmar, chegada, check-in, falta, cancelar).',
  ] },
  { versao: '2026-12-u', data: 'dezembro de 2026', titulo: 'Relacionados ao lado e marcados no card do médico', itens: [
    'Os Relacionados abrem num painel à direita: a tela atual continua aberta e preenchida; fechar (ou Esc) volta para ela.',
    'O Novo agendamento ficou sozinho: os pacientes marcados no dia, com Confirmar, Chegada, Check-in, Falta e Cancelar, aparecem no card de cada médico e na agenda do médico.',
  ] },
  { versao: '2026-12-t', data: 'dezembro de 2026', titulo: 'Agenda e agendamento numa tela só', itens: [
    'Consulta: ao escolher a especialidade aparecem os médicos que atendem no dia; ao escolher o médico abre a agenda dele (com escolha quando há duas agendas no dia).',
    'Os filtros mudam com o tipo: consulta, exame, cirurgia e medicação.',
    'A Agenda virou o bloco "Agendamentos do dia" do Novo agendamento, que acompanha o dia do calendário.',
    'Histórico de agendamento do paciente em página própria, com filtro em cada coluna, também a partir de Pacientes.',
  ] },
  { versao: '2026-12-s', data: 'dezembro de 2026', titulo: 'Leva 17: chaves restritas, utilidades e tabagismo', itens: [
    'Chaves (Rotina do setor): chave restrita só para quem está na lista, documento e prazo na retirada, extravio e reposição com a fechadura trocada.',
    'Energia, água e gás: leitura dos medidores, consumo por dia, alerta quando passa 30% da média e meta mensal.',
    'Cessação do tabagismo: Fagerström, tratamento, retornos com monóxido de carbono e abstinência após 4 semanas.',
  ] },
  { versao: '2026-12-r', data: 'dezembro de 2026', titulo: 'Menu mais enxuto', itens: [
    'Início: o Meu dia e, logo abaixo, os módulos numa tela só (o logo do menu também leva para lá).',
    'Busca única no menu, "Buscar tela ou paciente" (Ctrl K): sem digitar, mostra as últimas telas e os favoritos.',
    'Rodapé do menu numa linha: clique no seu nome para Minha conta, Novidades, Preferências, tema, trocar senha e sair.',
    'A seção Recentes saiu do menu: os módulos ganharam o espaço.',
  ] },
  { versao: '2026-12-q', data: 'dezembro de 2026', titulo: 'Leva 16', itens: [
    'Nova tela "Necrotério, elevadores e intérpretes" (Apoio › Serviços internos).',
    'Necrotério: entrada só com óbito registrado e conferência por duas pessoas; liberação com declaração de óbito ou guia do IML/SVO.',
    'Elevadores: preventiva mensal, inspeção anual, ocorrências (pessoa presa é urgente) e interdição.',
    'Intérpretes de Libras e idiomas; consentimento e alta só com intérprete profissional ou da equipe.',
  ] },
  { versao: '2026-12-p', data: 'dezembro de 2026', titulo: 'Leva 15', itens: [
    'Nova tela "Terceiros, obras e capelania" (Apoio › Serviços internos).',
    'Portaria de terceirizados: entrada só com contrato, ASO e NR-32 em dia; quem está dentro do hospital agora.',
    'Obras com classe de risco de infecção (ICRA), medidas exigidas, liberação da CCIH e inspeção diária; falha suspende a obra.',
    'Capelania: pedido de visita com consentimento do paciente, prazo de 2 h (urgente) ou 24 h e registro do apoio, sem dado clínico.',
  ] },
  { versao: '2026-12-o', data: 'dezembro de 2026', titulo: 'Navegação por módulos', itens: [
    'Menu por seções: Início, Atendimento, Clínico, Apoio e logística, Gestão financeira e Configurações (só administrador), com um grupo aberto por vez.',
    'Meu dia ganhou item e endereço próprios (#/meu-dia); os cartões mostram só o que o seu perfil e o plano do hospital liberam.',
    'Roda com os 11 módulos (Oncologia ganhou o seu): o clique abre a página do módulo com as telas em cartões.',
    'Caminho no topo de cada tela, bloco "Relacionados" e atalho "Configurar agenda" na Agenda.',
    'Licenças: módulo fora do plano aparece com cadeado e não abre; a tela Licenças mostra o plano contratado.',
  ] },
  { versao: '2026-12-n', data: 'dezembro de 2026', titulo: 'Leva 14', itens: [
    'Nova tela "Voluntários, refeitório e empréstimos" (Apoio).',
    'Refeitório: registro pelo crachá (uma refeição de cada por dia, no horário), refeição de terceiro autorizada e painel com previsão.',
    'Voluntariado: termo de adesão com validade, escala de turnos por área com vagas, entrada e saída, e horas no ano.',
    'Empréstimo de cadeira de rodas, andador e itens de conforto, com prazo, atrasos e devolução com o estado do item.'] },
  { versao: '2026-12-m', data: 'dezembro de 2026', titulo: 'Leva 13', itens: [
    'Nova tela "Pertences, achados e uniformes" (Apoio).',
    'Pertences do paciente: saco com lacre, valores no cofre com testemunha e devolução com conferência; o que não for retirado em 30 dias vai para achados e perdidos.',
    'Achados e perdidos: código para etiquetar, devolução ao dono pela descrição e destino depois do prazo (medicamento só descarte; documento, dinheiro e joia só para a autoridade).',
    'Uniformes: entrega por pessoa (até 5 peças de cada tipo), devolução, baixa e ficha para o desligamento.'] },
  { versao: '2026-12-l', data: 'dezembro de 2026', titulo: 'Leva 12', itens: [
    'Nova tela "Estacionamento, armários e crachás" (Apoio), com consulta rápida da portaria: digite a placa ou o crachá e veja se está liberado.',
    'Estacionamento: vagas por tipo (PCD, idoso, gestante, ambulância) e autorização de veículo da equipe com vaga fixa e validade.',
    'Armários dos vestiários: atribuição, devolução com conferência da chave e bloqueio até a troca do segredo.',
    'Crachás funcionais: emissão, bloqueio por perda ou roubo com 2ª via, devolução no desligamento.'] },
  { versao: '2026-12-k', data: 'dezembro de 2026', titulo: 'Leva 11', itens: [
    'Nova tela "Ideias e clima" (Apoio): banco de ideias de melhoria com votos da equipe, avaliação e resultado da implantação.',
    'Mural de reconhecimento entre colegas, com aplausos e destaques do mês.',
    'Pesquisa de clima anônima (eNPS e cinco afirmações): ninguém vê quem respondeu, e o resultado só aparece com o mínimo de respostas.',
    'Busca geral (Ctrl+K): "Enviar ideia de melhoria", "Reconhecer um colega" e "Pesquisa de clima".'] },
  { versao: '2026-12-j', data: 'dezembro de 2026', titulo: 'Leva 10', itens: [
    'Nova tela "Documentos e comissões" (Apoio): POPs, protocolos, manuais e políticas com código, versões e aprovação por outro administrador.',
    'Texto aprovado congelado (conferência SHA-256), leitura confirmada pela equipe e revisão periódica com aviso.',
    'Reuniões das comissões com pauta, participantes, ata congelada ao encerrar e encaminhamentos com prazo.',
    'Busca geral (Ctrl+K): "POPs e protocolos" e "Ata de reunião de comissão".'] },
  { versao: '2026-12-i', data: 'dezembro de 2026', titulo: 'Leva 9', itens: [
    'Nova tela "Gestão administrativa" (Apoio): validade de alvará, licença sanitária, AVCB e CNES, com aviso antes de vencer e histórico de renovações.',
    'Frota: saída e retorno de ambulâncias e veículos com km, abastecimento com consumo médio e revisão por quilometragem; veículo com licenciamento ou seguro vencido não sai.',
    'Férias, folgas e licenças planejadas da equipe, com limite de ausentes por setor.',
    'Busca geral (Ctrl+K): "Frota", "Registrar férias ou folga" e "Documentos regulatórios".'] },
  { versao: '2026-12-h', data: 'dezembro de 2026', titulo: 'Leva 8', itens: [
    'Nova tela "Serviços internos" (Apoio): reserva de salas e equipamentos de apoio sem choque de horário.',
    'Chamados entre setores (TI, copa, serviços gerais, transporte de documentos) com prazo pela prioridade, atendimento e avaliação.',
    'Malote de documentos com código, recebimento e aviso de remessa parada há mais de 24 horas.',
    'Busca geral (Ctrl+K): "Abrir chamado interno" e "Reservar sala ou equipamento".'] },
  { versao: '2026-12-g', data: 'dezembro de 2026', titulo: 'Leva 7', itens: [
    'Nova tela "Rotina do setor" (Apoio): checklists de abertura e fechamento, com observação obrigatória no que não estiver conforme.',
    'Livro de ocorrências administrativas, encerradas pela administração com a providência.',
    'Achados e perdidos: guardar, entregar a quem retirou ou descartar.',
    'Controle de chaves: quem está com cada chave e desde quando; aviso de chave fora há mais de 12 horas.'] },
  { versao: '2026-12-f', data: 'dezembro de 2026', titulo: 'Leva 6', itens: [
    'Nova tela "Mural e plantão" (Apoio): comunicados da administração com ciência, passagem de plantão com pendências e ramais internos.',
    'Comunicado urgente aparece numa faixa no topo até você dar ciência; o menu mostra quantos faltam ler.',
    'Busca geral (Ctrl+K) encontra ramais; Enter copia o número.',
    'Alt+1 a Alt+9 abrem as telas favoritas; F1 mostra a ajuda da tela aberta.'] },
  { versao: '2026-12-e', data: 'dezembro de 2026', titulo: 'Leva 5', itens: [
    'Agenda: "Horários de pico" (mapa de calor por dia da semana e hora) e o próximo atendimento do dia em destaque.',
    'Clique no protocolo para copiá-lo.',
    'Relógio do plantão no menu lateral; tela cheia; "Abrir sempre nesta tela" no menu Minha conta.',
    'Aviso antes de fechar a página com um formulário preenchido e botão de voltar ao topo.',
    'Para o administrador: Status do sistema (banco, integrações, versão).'] },
  { versao: '2026-12-d', data: 'dezembro de 2026', titulo: 'Leva 4', itens: [
    'Menu "Minha conta": minha atividade, meus acessos (encerre sessões de outros computadores), lembretes do plantão e modo foco.',
    'Relatar um problema direto da tela, com os detalhes técnicos para o administrador.',
    'Agenda: visão do mês com a ocupação de cada dia.',
    'Busca geral encontra o atendimento pelo protocolo (também pela etiqueta).',
    'Aviso antes de a sessão expirar, barra de carregamento e aviso quando sai uma versão nova.'] },
  { versao: '2026-12-c', data: 'dezembro de 2026', titulo: 'Leva 3', itens: [
    'Instale o Croft como aplicativo (ícone próprio, abre em janela, carrega mesmo com a internet instável).',
    'Notificações de novos alertas quando o sistema está em outra janela (ative em Preferências).',
    'Modo painel para a TV do posto, com contagens ao vivo e sem dado de paciente.',
    'Carga da agenda dos próximos 7 dias no Meu dia.',
    'Ditado por voz nos campos de texto (opcional) e leitura do código da pulseira pela câmera.',
    'Escolha as colunas de cada tabela; o cabeçalho fica fixo ao rolar.',
    'Ficha rápida do paciente direto da busca geral.'] },
  { versao: '2026-12-b', data: 'dezembro de 2026', titulo: 'Leva 2', itens: [
    'Tabelas que ordenam, filtram e exportam CSV.', 'Busca geral (Ctrl+K) e atalhos de teclado.', 'Agenda em grade por sala.',
    'Alertas ao vivo no menu.', 'Preferências de exibição e proteção de tela.', 'Indicador de conexão, impressão com cabeçalho e link de cada tela.'] },
  { versao: '2026-12-a', data: 'dezembro de 2026', titulo: 'Leva 1', itens: ['Cabeçalho padrão nas telas, Meu dia, favoritas e recentes, tema escuro.'] },
];
const LS_NOV = 'lsNovidadeVista';
function novidades() {
  const dlg = document.createElement('dialog');
  dlg.id = 'novidades'; dlg.className = 'novidades';
  dlg.innerHTML = `<h3>${icone('estrela')}Novidades do Croft</h3>${NOVIDADES.map((n) => `<section><h4>${esc(n.titulo)} <small>${esc(n.data)}</small></h4>
    <ul>${n.itens.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></section>`).join('')}
    <div class="actions"><button type="button" class="primary" data-fechar>Fechar</button></div>`;
  document.body.append(dlg);
  dlg.querySelector('[data-fechar]').addEventListener('click', () => dlg.close());
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'novBtn'; b.className = 'link'; b.innerHTML = `${icone('estrela')}Novidades`;
  const marcar = () => b.classList.toggle('tem-novidade', ls.get(LS_NOV) !== NOVIDADES[0].versao);
  document.querySelector('.topbar .user-acoes')?.prepend(b);
  const abrir = () => { dlg.showModal(); ls.set(LS_NOV, NOVIDADES[0].versao); marcar(); };
  b.addEventListener('click', abrir); marcar();
  return abrir;
}

// ------------------------------------------------------------------ CPF mascarado nas telas de consulta (ADR-707)
// Recepção, faturamento e administração veem o número ao clicar em "Mostrar"; os demais, só a parte do meio.
export const cpfMascarado = (c) => (c ? `***.${c.slice(3, 6)}.${c.slice(6, 9)}-**` : '');
export const cpfHtml = (c, papel) => (!c ? '' : `<span class="cpf-m">${cpfMascarado(c)}</span>${['recepcao', 'faturamento', 'admin'].includes(papel) ? ` <button type="button" class="link cpf-ver" data-cpf="${esc(c)}" aria-label="Mostrar o CPF completo">Mostrar</button>` : ''}`);
document.addEventListener('click', (ev) => {
  const b = ev.target.closest?.('.cpf-ver');
  if (!b) return;
  const m = b.previousElementSibling, aberto = !m.textContent.startsWith('*');
  m.textContent = aberto ? cpfMascarado(b.dataset.cpf) : b.dataset.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  b.textContent = aberto ? 'Mostrar' : 'Ocultar'; b.setAttribute('aria-label', aberto ? 'Mostrar o CPF completo' : 'Ocultar o CPF');
});

// ------------------------------------------------------------------ ADR-369 e ADR-707: ficha rápida do paciente (resumo 360 ao lado da tela)
function fichaRapida(api, irPara, g = {}) {
  const ficha = document.createElement('aside');
  ficha.id = 'fichaRapida'; ficha.className = 'ficha-rapida'; ficha.hidden = true; ficha.setAttribute('aria-label', 'Resumo do paciente');
  (document.getElementById('app') ?? document.body).append(ficha);
  let volta = null, seq = 0, foto = null;
  const fechar = () => { seq += 1; ficha.hidden = true; if (foto) { URL.revokeObjectURL(foto); foto = null; } if (volta?.isConnected) volta.focus(); volta = null; };
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !ficha.hidden && !document.querySelector('dialog[open]')) fechar(); });
  const hm = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: g.tz?.() });
  const dt = (iso) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: g.tz?.() });
  return async (pac) => {
    if (ficha.hidden) volta = document.activeElement;
    if (foto) { URL.revokeObjectURL(foto); foto = null; }
    const n = ++seq;
    ficha.hidden = false;
    ficha.innerHTML = `<p class="muted estado-carregando" role="status">Carregando…</p><button type="button" class="fr-fechar" aria-label="Fechar">×</button>`;
    ficha.querySelector('.fr-fechar').onclick = fechar;
    let f, d;
    try { [f, d] = await Promise.all([api('GET', `/patients/${pac.id}/ficha`), api('GET', `/patients/${pac.id}/appointments?limite=40`)]); }
    catch (e) { if (n !== seq) return; ficha.innerHTML = `<p class="estado-erro" role="alert">${esc(e.message)}</p><button type="button" data-fechar>Fechar</button>`; ficha.querySelector('[data-fechar]').onclick = fechar; return; }
    if (n !== seq) return;   // já abriu outro paciente ou fechou
    const p = f.paciente, i = f.indicadores, papel = g.papel?.(), agora = Date.now(), nome = p.nome_social || p.nome;
    const pass = d.agendamentos.filter((a) => new Date(a.inicio).getTime() < agora - 3600e3).slice(0, 5);
    const linha = (quando, o, sub, sit) => `<li><span class="fr-quando">${esc(quando)}</span><span class="fr-o-que">${esc(o)}<small>${esc(sub)}</small></span>${sit}</li>`;
    const selo = (st) => (g.badge ? g.badge(st) : `<span class="badge b-${esc(st)}">${esc(String(st).replaceAll('_', ' '))}</span>`);
    const dado = (rot, html, largo) => `<div${largo ? ' class="fr-largo"' : ''}><dt>${rot}</dt><dd>${html || '<span class="muted">—</span>'}</dd></div>`;
    const venc = p.carteirinha_validade, hoje = new Date().toLocaleDateString('sv-SE', { timeZone: g.tz?.() });
    const fone = (t) => (g.fone ? g.fone(t) : t) ?? '';
    const emerg = [p.contato_emergencia, p.parentesco_emergencia && `(${p.parentesco_emergencia})`, fone(p.telefone_emergencia)].filter(Boolean).join(' ');
    const podeAgendar = ['recepcao', 'admin'].includes(papel) && !p.unificado_em;
    ficha.innerHTML = `<header class="fr-cab"><span class="fr-avatar" id="frFoto" aria-hidden="true">${esc(iniciais(nome))}</span>
        <div><h2>${esc(nome)}</h2><p>${p.nome_social ? `Nome civil: ${esc(p.nome)} · ` : ''}${esc([idadeCompleta(p.data_nascimento, hoje), { F: 'feminino', M: 'masculino' }[p.sexo], p.data_nascimento && `nasc. ${p.data_nascimento.split('-').reverse().join('/')}`].filter(Boolean).join(' · '))}</p></div>
        <button type="button" class="fr-fechar" title="Fechar (Esc)" aria-label="Fechar">×</button></header>
      <div class="fp-alertas fr-alertas">${g.alertas?.(f) ?? ''}</div>
      <div class="fr-acoes">${podeAgendar ? '<button type="button" class="primary sm" data-fr="agendar">Agendar</button>' : ''}<button type="button" class="sm" data-fr="ficha">Ficha completa</button><button type="button" class="sm" data-fr="pep">Prontuário</button><button type="button" class="sm" data-fr="hist">Histórico</button></div>
      <dl class="fr-dados">${dado('Prontuário', esc(p.prontuario ?? ''))}${dado('CPF', cpfHtml(p.cpf, papel))}
        ${dado('Convênio', esc(p.convenio ? [p.convenio, p.plano].filter(Boolean).join(' · ') : 'Particular'))}${dado('Carteirinha', venc ? `${venc < hoje ? '<b class="fr-faltas">vencida em ' : '<span>válida até '}${esc(venc.split('-').reverse().join('/'))}${venc < hoje ? '</b>' : '</span>'}` : '')}
        ${dado('WhatsApp', esc(fone(p.telefone)))}${dado('Nome da mãe', esc(p.nome_mae ?? ''))}
        ${dado('Emergência', esc(emerg), true)}${(f.responsaveis ?? []).length ? dado('Responsáveis', f.responsaveis.map((r) => `${esc(r.nome)} (${esc(r.parentesco_nome)}${r.responsavel_legal ? ', legal' : ''}) ${esc(fone(r.telefone))}`).join('<br>'), true) : ''}</dl>
      <dl class="fr-dados fr-num">${dado('Atendidos', String(i.realizados))}${dado('Faltas', i.falta_muito ? `<b class="fr-faltas">${i.faltas}</b>` : String(i.faltas))}${dado('Em aberto', f.financeiro.pendencia.quantidade ? `<b class="fr-faltas">${f.financeiro.pendencia.quantidade} pendência(s)</b>` : 'nada')}</dl>
      <h3>Próximos</h3>${f.proximos.length ? `<ul class="fr-lista">${f.proximos.slice(0, 5).map((a) => linha(`${a.data.split('-').reverse().join('/')} ${a.hora}`, a.servico, [a.sala, a.prestador].filter(Boolean).join(' · '), selo(a.status))).join('')}</ul>` : '<p class="muted small">Nenhum horário marcado.</p>'}
      <h3>Últimas chegadas</h3>${(f.chegadas ?? []).length ? `<ul class="fr-lista">${f.chegadas.map((c) => linha(`${dt(c.em)} ${hm(c.em)}`, c.servico, [`senha ${c.senha}`, c.prestador].filter(Boolean).join(' · '), c.espera_min == null ? '' : `<span class="fr-espera">esperou ${c.espera_min} min</span>`)).join('')}</ul>` : '<p class="muted small">Nenhuma chegada registrada na recepção.</p>'}
      <h3>Atendimentos anteriores</h3>${pass.length ? `<ul class="fr-lista">${pass.map((a) => linha(`${dt(a.inicio)} ${hm(a.inicio)}`, a.servico, [a.sala, a.prestador?.nome].filter(Boolean).join(' · '), selo(a.status))).join('')}</ul>` : '<p class="muted small">Sem histórico.</p>'}`;
    ficha.scrollTop = 0;
    ficha.querySelector('.fr-fechar').onclick = fechar;
    ficha.querySelectorAll('[data-fr]').forEach((b) => b.addEventListener('click', () => { volta = null; fechar(); g[b.dataset.fr]?.(p); }));
    if (f.tem_foto && g.apiBlob) g.apiBlob(`/patients/${p.id}/foto`).then((x) => { if (n !== seq) return; foto = URL.createObjectURL(x); ficha.querySelector('#frFoto').innerHTML = `<img src="${foto}" alt="">`; }).catch(() => {});
    ficha.querySelector('.fr-fechar').focus();
  };
}

/** Liga a leva 3. Devolve as ações para a busca geral e o abridor da ficha do paciente. */
export function iniciarRecursos({ api, irPara, paciente }) {
  const acoesTopo = document.querySelector('.topbar .user-acoes');
  if (acoesTopo && !document.getElementById('instalarBtn')) {
    acoesTopo.insertAdjacentHTML('afterbegin', `<button type="button" id="instalarBtn" class="link" ${pedidoInstalar ? '' : 'hidden'}>${icone('baixar')}Instalar aplicativo</button>`);
    document.getElementById('instalarBtn').addEventListener('click', instalar);
  }
  notificacoes();
  const equipar = ditado();
  prefsExtras(equipar);
  const painel = modoPainel();
  const abrirNovidades = novidades();
  const abrirFicha = fichaRapida(api, irPara, paciente);
  setTimeout(() => tour(), 1200);
  return {
    abrirFicha, lerCodigo: temLeitor() ? lerCodigo : null,
    acoes: [
      { id: 'painel', titulo: 'Modo painel (TV do posto)', sub: 'Contagens ao vivo em tela cheia, sem dado de paciente', icone: 'pulso', rodar: () => painel() },
      { id: 'notif', titulo: 'Ativar ou desativar notificações', sub: 'Avisa novos alertas quando o sistema está em outra janela', icone: 'alerta', rodar: () => alternarNotificacoes() },
      { id: 'novidades', titulo: 'Novidades do sistema', icone: 'estrela', rodar: () => abrirNovidades() },
      { id: 'tour', titulo: 'Rever o tour de apresentação', icone: 'casa', rodar: () => tour(true) },
      { id: 'instalar', titulo: 'Instalar como aplicativo', sub: 'Ícone próprio e janela separada', icone: 'baixar', rodar: instalar },
    ],
  };
}
