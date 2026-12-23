// Liga System — preferências de exibição, proteção de tela por inatividade e indicador de conexão (ADR-354, ADR-356, ADR-357).
// Tudo no navegador (localStorage), sem servidor: cada computador guarda o seu jeito.
import { icone } from './icones.js';

const LS = 'lsPrefs';
const PADRAO = { fonte: '100', contraste: 'normal', densidade: 'confortavel', protecao: '10' };
export const OPCOES = {
  fonte: [['90', 'Menor'], ['100', 'Padrão'], ['112', 'Maior'], ['125', 'Bem maior']],
  contraste: [['normal', 'Normal'], ['alto', 'Alto contraste']],
  densidade: [['confortavel', 'Confortável'], ['compacta', 'Compacta (mais linhas na tela)']],
  protecao: [['0', 'Desligada'], ['5', '5 minutos'], ['10', '10 minutos'], ['15', '15 minutos'], ['30', '30 minutos']],
};

export function lerPrefs() {
  try { const v = JSON.parse(localStorage.getItem(LS) ?? '{}');
    return Object.fromEntries(Object.entries(PADRAO).map(([k, d]) => [k, OPCOES[k].some(([o]) => o === String(v?.[k])) ? String(v[k]) : d])); }
  catch { return { ...PADRAO }; }
}
export function aplicarPrefs(p = lerPrefs()) {
  const h = document.documentElement;
  h.style.setProperty('--escala', String(Number(p.fonte) / 100));
  h.dataset.contraste = p.contraste;
  h.dataset.densidade = p.densidade;
  return p;
}

// ------------------------------------------------------------------ proteção de tela por inatividade
let ultimo = Date.now(), timerProt;
function protecao(getMin) {
  const ov = document.createElement('div');
  ov.id = 'protecao'; ov.className = 'protecao'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', 'Tela protegida');
  ov.innerHTML = `<div class="pr-cartao">${icone('cadeado')}<b class="pr-hora"></b><h2>Tela protegida</h2>
    <p>Os dados de pacientes ficaram ocultos por inatividade (LGPD). A sessão continua aberta.</p>
    <button type="button" class="primary" id="prVoltar">Continuar trabalhando</button><small>ou pressione qualquer tecla</small></div>`;
  document.body.append(ov);
  const hora = ov.querySelector('.pr-hora');
  let relogio;
  const mostrar = () => {
    if (ov.classList.contains('ativa') || document.getElementById('app')?.hidden !== false || document.body.classList.contains('modo-painel')) return;   // TV do posto não bloqueia (ADR-362)
    document.querySelectorAll('dialog[open]').forEach((d) => d.close?.());
    const tic = () => { hora.textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); };
    tic(); relogio = setInterval(tic, 15000);
    ov.classList.add('ativa'); document.body.classList.add('protegida');
    ov.querySelector('#prVoltar').focus();
  };
  const esconder = () => { ov.classList.remove('ativa'); document.body.classList.remove('protegida'); clearInterval(relogio); ultimo = Date.now(); };
  ov.querySelector('#prVoltar').addEventListener('click', esconder);
  document.addEventListener('keydown', (ev) => { if (ov.classList.contains('ativa')) { ev.preventDefault(); esconder(); } }, true);
  ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'].forEach((e) => addEventListener(e, () => { if (!ov.classList.contains('ativa')) ultimo = Date.now(); }, { passive: true }));
  clearInterval(timerProt);
  timerProt = setInterval(() => { const m = Number(getMin()); if (m > 0 && Date.now() - ultimo > m * 60000) mostrar(); }, 5000);
  return mostrar;
}

// ------------------------------------------------------------------ indicador de conexão
function conexao(acoes) {
  const chip = document.createElement('span');
  chip.id = 'conexao'; chip.className = 'conexao'; chip.setAttribute('role', 'status');
  acoes.before(chip);
  const faixa = document.createElement('div');
  faixa.id = 'semConexao'; faixa.className = 'sem-conexao'; faixa.hidden = true; faixa.setAttribute('role', 'alert');
  faixa.innerHTML = `${icone('sinal')}<span>Sem conexão com o servidor. O que estiver na tela pode estar desatualizado; nada novo é gravado até a conexão voltar.</span>`;
  document.querySelector('main')?.prepend(faixa);
  const marcar = (ok) => {
    chip.className = `conexao ${ok ? 'on' : 'off'}`;
    chip.innerHTML = `<i></i>${ok ? 'Conectado' : 'Sem conexão'}`;
    chip.title = ok ? `Servidor respondeu às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : 'Tentando reconectar…';
    faixa.hidden = ok;
  };
  const testar = async () => {
    if (!navigator.onLine) return marcar(false);
    try { const r = await fetch('/health', { cache: 'no-store' }); marcar(r.ok); } catch { marcar(false); }
  };
  addEventListener('online', testar); addEventListener('offline', () => marcar(false));
  setInterval(() => { if (document.visibilityState === 'visible') testar(); }, 60000);
  testar();
}

// ------------------------------------------------------------------ painel de preferências
export function iniciarPreferencias({ aplicarTema }) {
  if (document.getElementById('prefsBtn')) return {};
  let prefs = aplicarPrefs();
  const acoes = document.querySelector('.topbar .user-acoes');
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'prefsBtn'; b.className = 'link'; b.innerHTML = `${icone('ajustes')}Preferências`;
  acoes?.prepend(b);
  const dlg = document.createElement('dialog');
  dlg.id = 'prefs'; dlg.className = 'prefs';
  const grupo = (k, titulo) => `<fieldset><legend>${titulo}</legend><div class="prefs-ops">${OPCOES[k].map(([v, t]) =>
    `<label><input type="radio" name="${k}" value="${v}"><span>${t}</span></label>`).join('')}</div></fieldset>`;
  dlg.innerHTML = `<h3>${icone('ajustes')}Preferências de exibição</h3>
    <p class="muted small">Valem só neste computador. Ajudam na leitura em monitores distantes, no plantão noturno e em telas pequenas.</p>
    ${grupo('fonte', 'Tamanho do texto')}${grupo('contraste', 'Contraste')}${grupo('densidade', 'Densidade das tabelas')}
    <fieldset><legend>Tema</legend><div class="prefs-ops"><label><input type="radio" name="tema" value="claro"><span>Claro</span></label>
      <label><input type="radio" name="tema" value="escuro"><span>Escuro</span></label></div></fieldset>
    ${grupo('protecao', 'Proteger a tela após inatividade')}
    <div class="actions"><button type="button" data-padrao>Restaurar padrão</button><button type="button" class="primary" data-fechar>Pronto</button></div>`;
  document.body.append(dlg);
  const sincronizar = () => {
    Object.entries(prefs).forEach(([k, v]) => { const r = dlg.querySelector(`input[name="${k}"][value="${v}"]`); if (r) r.checked = true; });
    const t = dlg.querySelector(`input[name="tema"][value="${document.documentElement.dataset.tema}"]`); if (t) t.checked = true;
  };
  dlg.addEventListener('change', (ev) => {
    const { name, value } = ev.target;
    if (name === 'tema') { try { localStorage.setItem('lsTema', value); } catch { /* */ } aplicarTema(value); return; }
    prefs = { ...prefs, [name]: value };
    try { localStorage.setItem(LS, JSON.stringify(prefs)); } catch { /* */ }
    aplicarPrefs(prefs);
  });
  dlg.querySelector('[data-padrao]').addEventListener('click', () => {
    prefs = { ...PADRAO }; try { localStorage.removeItem(LS); } catch { /* */ } aplicarPrefs(prefs); sincronizar();
  });
  dlg.querySelector('[data-fechar]').addEventListener('click', () => dlg.close());
  const abrir = () => { sincronizar(); dlg.showModal(); };
  b.addEventListener('click', abrir);
  const bloquear = protecao(() => prefs.protecao);
  if (acoes) conexao(acoes);
  return { abrir, bloquear };
}
