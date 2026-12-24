// Liga System — nome acessível para os campos sem rótulo (ADR-519).
// Filtros das telas (situação, data, período, convênio…) costumam ser um <select> ou <input type="date"> soltos na barra,
// sem <label>: o leitor de tela anunciava só "caixa de combinação". Aqui cada campo sem nome ganha um aria-label tirado do
// próprio id ou name (o sufixo depois do prefixo do módulo: stSituacao → "Situação"), do placeholder, do title ou da
// primeira opção. Vale para o que já está na página e para o que o JS cria depois (MutationObserver).

const NOMES = {
  situacao: 'Situação', sit: 'Situação', status: 'Situação', ctsituacao: 'Situação',
  data: 'Data', date: 'Data', dia: 'Dia', de: 'Data inicial', ate: 'Data final', ini: 'Data inicial', fim: 'Data final',
  dias: 'Período (dias)', periodo: 'Período', semana: 'Semana', mes: 'Mês', ano: 'Ano', competencia: 'Competência',
  tipo: 'Tipo', kind: 'Tipo', cat: 'Categoria', categoria: 'Categoria', grupo: 'Grupo', classe: 'Classe',
  convenio: 'Convênio', plano: 'Plano', esp: 'Especialidade', proc: 'Procedimento', prof: 'Profissional', medico: 'Médico',
  sala: 'Sala', maq: 'Máquina', setor: 'Setor', unidade: 'Unidade', caixa: 'Caixa', conta: 'Conta', destino: 'Destino',
  origem: 'Origem', prioridade: 'Prioridade', finalidade: 'Finalidade', faixa: 'Faixa', visao: 'Visão', agente: 'Agente',
  programa: 'Programa', orgao: 'Órgão', refeicao: 'Refeição', modalidade: 'Modalidade', momento: 'Momento',
  gravidade: 'Gravidade', valor: 'Valor', turno: 'Turno', local: 'Local', ordem: 'Ordem', busca: 'Buscar', filtro: 'Filtro',
};
const CHAVES = Object.keys(NOMES).sort((a, b) => b.length - a.length);

/** Nome tirado do id (camelCase: o maior sufixo conhecido) ou do name. */
export function nomeDoId(id, name) {
  if (name) {
    const n = String(name).toLowerCase().replace(/_id$/, '').replace(/[^a-z]/g, '');
    if (NOMES[n]) return NOMES[n];
  }
  if (id) {
    for (const k of CHAVES) if (new RegExp(`[a-z]${k[0].toUpperCase()}${k.slice(1)}$`).test(id)) return NOMES[k];
  }
  return '';
}

const temNome = (el) => el.getAttribute('aria-label')?.trim() || el.getAttribute('aria-labelledby') || el.title?.trim()
  || el.closest('label') || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`));

function rotular(el) {
  if (el.type === 'hidden' || el.dataset.rot || temNome(el)) return;
  const opc = el.tagName === 'SELECT' ? el.options[0]?.textContent.trim() : '';
  const nome = nomeDoId(el.id, el.name) || el.placeholder?.trim() || (opc && opc.length <= 40 ? opc : '') || 'Campo';
  el.setAttribute('aria-label', nome);
  el.dataset.rot = '1';
}
const varrer = (raiz) => {
  if (raiz.nodeType !== 1) return;
  if (raiz.matches('select, textarea, input')) rotular(raiz);
  raiz.querySelectorAll?.('select, textarea, input').forEach(rotular);
};

// Diálogo aberto sem nome: o leitor de tela anuncia o primeiro título dele (ADR-521)
let nDlg = 0;
function nomearDialogo(d) {
  if (!(d instanceof HTMLDialogElement) || !d.open || d.getAttribute('aria-label')) return;
  const ref = d.getAttribute('aria-labelledby');
  if (ref && document.getElementById(ref)?.textContent.trim()) return;
  const h = d.querySelector('h1, h2, h3, legend');
  if (!h || !h.textContent.trim()) return;
  if (!h.id) h.id = `dlgTitulo${++nDlg}`;
  d.setAttribute('aria-labelledby', h.id);
}

export function iniciarRotulos() {
  varrer(document.body);
  new MutationObserver((ms) => ms.forEach((m) => {
    m.addedNodes.forEach(varrer);
    if (m.type === 'attributes') nomearDialogo(m.target);
    else if (m.target.closest?.('dialog[open]')) nomearDialogo(m.target.closest('dialog[open]'));
  })).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
}
