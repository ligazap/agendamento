// Croft — busca de paciente por CPF ou nome em todo o sistema (ADR-516).
// Os campos que pediam o prontuário (placeholder "Prontuário…" ou name="prontuario", também nos diálogos) passam a aceitar
// o CPF ou o nome: aparece a lista dos pacientes (GET /patients?busca=) e, ao escolher, o campo recebe o prontuário que a
// tela já espera. Na tela aparece o nome do paciente, com o CPF e o prontuário logo abaixo (ADR-708): quem lê vê a pessoa, e
// `el.value` (e o envio do formulário) continua com o prontuário. O prontuário digitado também vale, como terceira opção. Protocolos e códigos (ONC-…, REC-…) seguem como antes.
// Os filtros de lista ("Paciente: nome ou prontuário") só trocam o texto de ajuda: filtram pelo nome (ou CPF, no servidor).

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const soDigitos = (t) => String(t ?? '').replace(/\D/g, '');
const fmtCpf = (c) => { const d = soDigitos(c); return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : c ?? ''; };
const cpfCurto = (c) => { const d = soDigitos(c); return d.length === 11 ? `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**` : ''; };
/** Parece um prontuário (PR-000104), não um protocolo (ONC-2026-000123). */
const pareceProntuario = (v) => /^[\p{L}]{1,6}-?[\w-]*\d[\w-]*$/u.test(v) && !/-\d{4}-\d+$/.test(v);
const VALOR = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

/** O que foi digitado: CPF (só dígitos e pontuação), nome (letras) ou código (prontuário, protocolo: passa direto). */
export function tipoBusca(v) {
  const t = String(v ?? '').trim();
  if (!t) return 'vazio';
  if (/^[\d.\-\s]+$/.test(t)) return soDigitos(t).length >= 3 ? 'cpf' : 'curto';
  if (/\d/.test(t)) return 'codigo';
  return t.replace(/[^\p{L}]/gu, '').length >= 3 ? 'nome' : 'curto';
}

/** Texto de ajuda sem o prontuário. */
export function semProntuario(ph) {
  return String(ph)
    .replace(/^Prontuário do paciente(?: \(PR-…\))?$/i, 'CPF ou nome do paciente')
    .replace(/^Prontuário \(PR-…\)$/i, 'CPF ou nome do paciente')
    .replace(/^Prontuário \((.+)\)$/i, 'CPF ou nome do paciente ($1)')
    .replace(/^Prontuário$/i, 'CPF ou nome do paciente')
    .replace(/^Prontuário(?=,| ou)/i, 'CPF, nome')
    .replace(/^(Paciente:?) nome ou prontuário$/i, '$1 nome ou CPF')
    .replace(/^Paciente(,| ou) prontuário/i, 'Paciente (nome ou CPF)$1')
    .replace(/\(nome ou CPF\) ou$/, '(nome ou CPF)')
    .replace(/\(nome ou CPF\), ou /, '(nome ou CPF) ou ')
    .replace(/, paciente ou prontuário$/i, ', paciente (nome ou CPF)')
    .replace(/^Nome, CPF, telefone ou prontuário$/i, 'CPF ou nome do paciente');
}

const rotuloProntuario = (el) => { const l = el.closest('label'); return !!l && /^\s*Prontuário\b/i.test(l.firstChild?.textContent ?? ''); };
const ehCampoDeBusca = (el) => !['hidden', 'checkbox', 'radio', 'date', 'number'].includes(el.type)
  && (el.matches('input[name="prontuario"]') || /^Prontuário/i.test(el.placeholder ?? '') || (!el.placeholder && rotuloProntuario(el)));
const DICA = 'Digite o CPF ou o nome completo. O prontuário também é aceito.';
const ehFiltro = (el) => !ehCampoDeBusca(el) && /prontuário/i.test(el.placeholder ?? '') && !/comiss/i.test(el.placeholder);

export function iniciarBuscaPaciente({ api, ignorar = ['#nvPacBusca', '#pacBusca'] }) {
  const lista = document.createElement('div');
  lista.id = 'pbLista'; lista.className = 'pb-lista'; lista.setAttribute('role', 'listbox'); lista.hidden = true;
  document.body.append(lista);
  let alvo = null, itens = [], ativo = -1, timer = 0, seq = 0;

  const fechar = () => { lista.hidden = true; itens = []; ativo = -1; alvo?.setAttribute('aria-expanded', 'false'); };
  const posicionar = () => {
    if (!alvo || lista.hidden) return;
    const r = alvo.getBoundingClientRect();
    lista.style.left = `${Math.max(8, r.left)}px`;
    lista.style.width = `${Math.max(360, r.width)}px`;
    const alto = lista.offsetHeight;
    lista.style.top = `${r.bottom + 4 + alto > innerHeight ? Math.max(8, r.top - 4 - alto) : r.bottom + 4}px`;
  };
  const marcar = (i) => {
    ativo = i;
    lista.querySelectorAll('[data-pb]').forEach((b, j) => { b.classList.toggle('is-ativo', j === i); b.setAttribute('aria-selected', String(j === i)); });
    lista.querySelectorAll('[data-pb]')[i]?.scrollIntoView({ block: 'nearest' });
  };
  const mostrar = (el, pacs, msg) => {
    alvo = el; itens = pacs;
    const casa = el.closest('dialog') ?? document.body;   // dentro de um diálogo aberto, a lista vai junto (camada de cima)
    if (lista.parentElement !== casa) casa.append(lista);
    lista.innerHTML = pacs.length
      ? pacs.map((p, i) => `<button type="button" role="option" data-pb="${i}" aria-selected="false"><b>${esc(p.nome)}</b>
          <small>${p.cpf ? `CPF ${esc(fmtCpf(p.cpf))}` : 'sem CPF'}${p.data_nascimento ? ` · nasc. ${esc(dataBR(p.data_nascimento))}` : ''}${p.prontuario ? ` · ${esc(p.prontuario)}` : ''}</small></button>`).join('')
      : `<p>${esc(msg ?? 'Nenhum paciente com esse CPF ou nome.')}</p>`;
    lista.hidden = false; el.setAttribute('aria-expanded', 'true');
    ativo = -1; posicionar();
  };
  // o campo mostra o nome; o valor continua sendo o prontuário, até alguém mexer no texto
  const conhecidos = new Map();
  let semAcesso = false;
  const guardar = (p) => { if (p?.prontuario) conhecidos.set(p.prontuario, p); };
  const mostrarNome = (el, p) => {
    VALOR.set.call(el, p.nome); el.pbPac = { nome: VALOR.get.call(el), prontuario: p.prontuario };
    el.dataset.pbNome = p.nome; el.title = [p.nome, p.cpf ? `CPF ${cpfCurto(p.cpf)}` : '', p.prontuario].filter(Boolean).join(' · ');
    abaixo(el, [p.cpf ? `CPF ${cpfCurto(p.cpf)}` : 'sem CPF', p.prontuario].join(' · '));
  };
  const esquecer = (el) => { if (!el.dataset.pbNome) return; delete el.pbPac; delete el.dataset.pbNome; el.title = DICA; abaixo(el, ''); };
  // o nome abaixo do campo empurra o botão ao lado: no meio de um clique, espera soltar, senão o clique se perde (ADR-709)
  let apertado = null;
  addEventListener('pointerdown', () => { let soltar; apertado = new Promise((r) => { soltar = r; });
    const fim = () => { removeEventListener('pointerup', fim, true); removeEventListener('pointercancel', fim, true); setTimeout(() => { apertado = null; soltar(); }, 30); };
    addEventListener('pointerup', fim, true); addEventListener('pointercancel', fim, true); }, true);
  /** Prontuário que já veio escrito (digitado, do rascunho ou de outra tela): troca pelo nome do paciente. */
  const reconhecer = async (el) => {
    const v = String(VALOR.get.call(el)).trim();
    if (el.pbPac || semAcesso || !pareceProntuario(v)) return;
    const chave = v.toUpperCase();
    if (!conhecidos.has(chave)) {
      try { guardar((await api('GET', `/patients?prontuario=${encodeURIComponent(chave)}`)).pacientes?.[0]); } catch (e) { if (e.status === 403) semAcesso = true; return; }
    }
    if (apertado) await apertado;
    const p = conhecidos.get(chave);
    if (p && !el.pbPac && VALOR.get.call(el).trim() === v) mostrarNome(el, p);
  };
  const trocarValor = (el) => Object.defineProperty(el, 'value', { configurable: true, enumerable: true,
    get() { const t = VALOR.get.call(this); return this.pbPac && t === this.pbPac.nome ? this.pbPac.prontuario : t; },
    set(v) { esquecer(this); VALOR.set.call(this, v); if (v) reconhecer(this); } });
  const abaixo = (el, nome) => {
    let n = el.nextElementSibling?.classList.contains('pb-nome') ? el.nextElementSibling : null;
    if (!nome) { n?.remove(); return; }
    if (!n) { n = document.createElement('small'); n.className = 'pb-nome'; el.after(n); }
    n.textContent = `✓ ${nome}`;
  };
  const escolher = (el, p) => {
    if (!p?.prontuario) { fechar(); return; }
    guardar(p); esquecer(el); mostrarNome(el, p);
    fechar();
    el.dispatchEvent(new Event('change', { bubbles: true }));
    // telas que buscavam com Enter no campo: segue como se o prontuário tivesse sido digitado (fora dos diálogos)
    if (typeof el.onkeydown === 'function' && !el.closest('dialog')) el.onkeydown(new KeyboardEvent('keydown', { key: 'Enter' }));
  };
  const procurar = async (el, auto) => {
    const v = el.value.trim(), tipo = tipoBusca(v);
    if (!['cpf', 'nome'].includes(tipo)) { if (alvo === el) fechar(); return null; }
    const n = ++seq;
    let pacs;
    try { ({ pacientes: pacs } = await api('GET', `/patients?busca=${encodeURIComponent(v)}`)); } catch (e) { mostrar(el, [], e.message); return null; }
    if (n !== seq || el.value.trim() !== v) return null;
    // CPF completo com um só paciente: escolhe sozinho
    if (auto && pacs.length === 1 && tipo === 'cpf' && soDigitos(v).length === 11) { escolher(el, pacs[0]); return pacs; }
    mostrar(el, pacs);
    return pacs;
  };

  const preparar = (el) => {
    if (el.dataset.pb || ignorar.some((s) => el.matches(s))) return;
    // cadastro do próprio paciente (o formulário também pede o CPF): o prontuário ali é o dele, não uma busca
    if (el.closest('form, dialog, .modal')?.querySelector('input[name="cpf"]')) { el.dataset.pb = 'nao'; return; }
    if (ehFiltro(el)) { el.dataset.pb = 'filtro'; el.placeholder = semProntuario(el.placeholder); return; }
    if (!ehCampoDeBusca(el)) return;
    el.dataset.pb = 'busca';
    el.placeholder = el.placeholder ? semProntuario(el.placeholder) : 'CPF ou nome do paciente';
    el.setAttribute('autocomplete', 'off'); el.title = DICA;
    trocarValor(el); reconhecer(el);
    el.setAttribute('role', 'combobox'); el.setAttribute('aria-autocomplete', 'list'); el.setAttribute('aria-controls', 'pbLista'); el.setAttribute('aria-expanded', 'false');
    const lab = el.closest('label');
    if (lab) for (const t of lab.childNodes) if (t.nodeType === 3 && /prontuário/i.test(t.textContent)) t.textContent = t.textContent.replace(/Prontuário/i, 'Paciente (CPF ou nome)');
    el.addEventListener('input', () => {
      clearTimeout(timer);
      if (el.pbPac && VALOR.get.call(el) !== el.pbPac.nome) esquecer(el);
      const v = el.value.trim();
      timer = setTimeout(() => procurar(el, true), tipoBusca(v) === 'cpf' && soDigitos(v).length === 11 ? 0 : 350);
    });
    el.addEventListener('change', () => reconhecer(el));
    el.addEventListener('focus', () => { if (el.pbPac) setTimeout(() => { if (el.pbPac && document.activeElement === el) el.select(); }); });   // digitar troca o paciente
    el.addEventListener('blur', () => setTimeout(() => { if (alvo === el && !lista.matches(':hover')) fechar(); }, 150));
  };
  const varrer = (raiz) => {
    if (raiz.nodeType !== 1) return;
    if (raiz.matches?.('input')) preparar(raiz);
    raiz.querySelectorAll?.('input[placeholder*="rontuário"], input[name="prontuario"], label input:not([placeholder])').forEach(preparar);
  };
  varrer(document.body);
  // o formulário envia o prontuário, não o nome que aparece no campo
  document.addEventListener('formdata', (ev) => {
    for (const el of ev.target.elements) if (el.pbPac && el.name && !el.disabled) ev.formData.set(el.name, el.value);
  });
  document.addEventListener('reset', (ev) => setTimeout(() => { for (const el of ev.target.elements ?? []) if (el.pbPac && VALOR.get.call(el) !== el.pbPac.nome) esquecer(el); }), true);
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(varrer))).observe(document.body, { childList: true, subtree: true });

  // Enter com CPF ou nome: não segue para a tela (que esperava o prontuário); escolhe o marcado ou o único da lista
  document.addEventListener('keydown', (ev) => {
    const el = ev.target;
    if (!(el instanceof HTMLInputElement) || el.dataset.pb !== 'busca') return;
    if (ev.key === 'Escape' && !lista.hidden) { ev.stopPropagation(); fechar(); return; }
    if (!lista.hidden && alvo === el && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && itens.length) {
      ev.preventDefault(); marcar((ativo + (ev.key === 'ArrowDown' ? 1 : itens.length - 1)) % itens.length); return;
    }
    if (ev.key !== 'Enter' || !['cpf', 'nome'].includes(tipoBusca(el.value))) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    if (!lista.hidden && alvo === el && ativo >= 0) { escolher(el, itens[ativo]); return; }
    clearTimeout(timer);
    procurar(el, false).then((pacs) => { if (pacs?.length === 1) escolher(el, pacs[0]); });
  }, true);
  lista.addEventListener('mousedown', (ev) => ev.preventDefault());   // o campo não perde o foco antes do clique
  lista.addEventListener('click', (ev) => { const b = ev.target.closest('[data-pb]'); if (b && alvo) escolher(alvo, itens[Number(b.dataset.pb)]); });
  addEventListener('scroll', posicionar, { passive: true, capture: true });
  addEventListener('resize', posicionar);
}
