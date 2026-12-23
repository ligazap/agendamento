// Liga System — menu lateral. Agrupa os botões de #tabs por área, com busca e versão recolhida no celular.
// Os botões continuam os mesmos (data-tab, data-role…): app.js segue tratando clique, permissão e restauração da aba.

import { icone } from './icones.js';

/** Ícone de cada grupo (chaves de ICONES em icones.js). As telas dentro do grupo ficam só com texto. */
const ICONE_GRUPO = {
  atendimento: 'agenda', regras: 'ajustes', assistencial: 'coracao', oncologia: 'fita', sadt: 'microscopio', hotelaria: 'cama',
  apoio: 'escudo', suprimentos: 'caixa', faturamento: 'recibo', financeiro: 'moedas', controladoria: 'balanca', gerencial: 'grafico',
  admin: 'engrenagem', outras: 'grade',
};

/** Áreas do menu, na ordem em que aparecem. Uma aba fora desta lista cai em "Outras telas". */
export const GRUPOS = [
  ['atendimento', 'Atendimento', ['agenda', 'novo', 'pacientes', 'fila', 'chamada', 'confirmacao', 'precheckin', 'preconsulta', 'checkout',
    'semhora', 'filavirtual', 'pedidosencaixe', 'respostaszap', 'reservas', 'remarcacao', 'retornos', 'faltosos', 'ligacoes', 'avisoatraso', 'acompanhante',
    'responsaveis', 'familia', 'convites', 'visitas', 'sac', 'transporte', 'teleconsulta', 'portal', 'agendaprof', 'calendario', 'mapaocupacao',
    'sobreaviso', 'trocahorario', 'cedervaga', 'antecipacao', 'consultaresultado', 'valorcritico', 'posalta', 'internacao', 'interconsulta',
    'segundaopiniao', 'prazoclinico', 'preparoconf', 'alergiacontraste', 'segurancarm', 'gestacaorad', 'anticoagulante', 'radiacaoacum', 'suspensaomed', 'glicemiapet', 'sintomasresp', 'amamentacao', 'acessovenoso', 'vacinapet', 'plaquetas', 'claustrofobia', 'neutropenia', 'pesopet', 'oxigenio', 'dialiseexame', 'termocontraste', 'dosecontraste', 'extravasamento', 'sensorglicose', 'marcapassorm', 'bariotc', 'iodoterapia', 'janelamenstrual', 'tatuagemrm', 'cafeinaestresse', 'radiologistacontraste', 'jejumcrianca', 'validadepedido', 'hidratacaocontraste', 'protocoloexame', 'lateralidade', 'preparointestinal', 'angiocoronaria', 'acompanhanterm', 'posprocedimento', 'obitos', 'reativacao', 'mutirao', 'grupos', 'series', 'filacirurgica']],
  ['regras', 'Regras da agenda', ['bloqueios', 'cotas', 'overbooking', 'atrasos', 'acesso', 'preferencias', 'substituicao', 'regrasretorno',
    'politicafaltas', 'prerequisitos', 'acessibilidade', 'janelaagenda', 'motivoscancel', 'remarcacoes', 'intervalos', 'sessoes', 'documentos',
    'vagasprotegidas', 'taxas', 'limitediario', 'pontualidade', 'duplicidade', 'restricoes', 'janelaenvio', 'autprevia', 'avisosagenda',
    'distribuicao', 'limitefuturo', 'lembretedia', 'prazocancel', 'liberacaoauto', 'demanda', 'ofertacascata', 'bloqueiodebito', 'precaucaosala', 'limitesclinicos', 'jejumhora', 'contrasterenal', 'latexsala', 'pesoequip', 'jejumdiabetico', 'salaespera', 'sedacao', 'recuperacao', 'ordemexames', 'horachegada', 'radiofarmaco', 'quimiopet', 'captacaopet', 'protesemamaria']],
  ['assistencial', 'Assistencial', ['prontuario', 'pa', 'enfermagem', 'cirurgico', 'leitos', 'quimio', 'ciclos', 'checkup', 'homecare', 'sintomas', 'contencao', 'cirurgiasegura', 'balancohidrico', 'glasgow', 'news', 'sondavesical', 'aprazamento', 'ventilacao', 'parenteral', 'portaagulha', 'morteencefalica', 'planoalta', 'transporteinterno',
    'atestados', 'receitas', 'encaminhamentos', 'pedidosexame', 'relmedicos', 'escala']],
  ['oncologia', 'Oncologia', ['reuniao', 'rhc', 'paliativos', 'conciliacao', 'farmacovigilancia', 'riscos', 'cateteres', 'pesquisa', 'oncogenetica',
    'dor', 'distress', 'navegacao', 'fertilidade', 'sobrevivencia', 'toxicidade', 'consentimento', 'rastreamento', 'biomarcadores', 'recist',
    'manipulacao', 'marcadores', 'linfedema', 'cardio', 'khorana', 'gcsf', 'g8', 'hepatiteb', 'lise', 'antiemese', 'ossea', 'irae', 'qtc',
    'profilaxia', 'dessens']],
  ['sadt', 'SADT', ['laboratorio', 'laudos', 'controlequalidade', 'duplaleitura', 'achadoincidental', 'exameinterrompido', 'repeticaoimagem', 'laudourgente', 'distribuicaolaudos', 'retificacaolaudo', 'exameanterior', 'copiaimagens', 'revisaopares', 'doseexame', 'dosimetro', 'tempolaudo', 'correlacaoradpat', 'lotecontraste', 'reacaocontraste', 'densidademamaria', 'tecnicohabilitado', 'transdutor', 'helio', 'epiradiologico', 'rejeito', 'geradortc', 'ativimetro', 'contaminacao', 'levantamento', 'fontesseladas', 'gestante', 'purezarq', 'geladeira', 'maospes', 'aquecedor', 'preparoiodo', 'doseadm', 'dosepediatrica', 'treinamentorp', 'lutecio', 'altarad', 'simulado', 'cnen', 'patologia', 'sangue', 'radioterapia', 'hemodialise', 'transplantes', 'imunizacao']],
  ['hotelaria', 'Hotelaria', ['higienizacao', 'rouparia', 'nutricao', 'conforto']],
  ['apoio', 'Apoio', ['equipe', 'rotina', 'servicos', 'gestaoadm', 'docqual', 'engaja', 'facilidades', 'pertences', 'voluntarios', 'same', 'ccih', 'hemocultura', 'notificacao', 'cme', 'sos', 'seguranca', 'manutencao', 'residuos', 'aguahd', 'gases', 'gerador', 'potabilidade', 'educacao', 'saudeocupacional', 'acidentebiologico', 'pmoc', 'pragas', 'extintores', 'lgpd', 'assinaturas']],
  ['suprimentos', 'Suprimentos', ['estoque', 'compras', 'licitacoes']],
  ['faturamento', 'Faturamento', ['fatpainel', 'financeiro', 'convenios', 'apac', 'aih', 'bpa', 'glosas', 'glanalise', 'contasaud', 'margem',
    'orcamentos', 'nfse']],
  ['financeiro', 'Financeiro', ['tesouraria', 'contas', 'retorno', 'fluxo', 'banco', 'cartoes', 'cobranca', 'honorarios', 'comissoes', 'dmed']],
  ['controladoria', 'Controladoria', ['contabilidade', 'custos', 'orcamento', 'patrimonio', 'investimentos']],
  ['gerencial', 'Gerencial', ['indicadores', 'relatorios', 'planejamento', 'bsc', 'comissaoobitos', 'revisaoprontuarios', 'credenciamento']],
  ['admin', 'Administração', ['auditoria', 'usuarios', 'webhooks']],
];

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Reorganiza `nav` (o #tabs) em grupos recolhíveis e põe a busca e o botão de menu no `header`. */
export function montarMenu(nav, header) {
  const botoes = [...nav.querySelectorAll('button[data-tab]')];
  const porTab = new Map(botoes.map((b) => [b.dataset.tab, b]));
  const usados = new Set(['inicio']);
  const frag = document.createDocumentFragment();

  const inicio = porTab.get('inicio');
  if (inicio) { inicio.classList.add('nav-home'); inicio.insertAdjacentHTML('afterbegin', icone('casa')); frag.append(inicio); }

  const grupo = (id, nome, lista) => {
    const d = document.createElement('details');
    d.className = 'nav-group';
    d.dataset.grupo = id;
    d.innerHTML = `<summary><span class="nav-label">${icone(ICONE_GRUPO[id])}${nome}</span></summary><div class="nav-items"></div>`;
    lista.forEach((b) => { usados.add(b.dataset.tab); d.lastElementChild.append(b); });
    frag.append(d);
  };
  GRUPOS.forEach(([id, nome, tabs]) => {
    const lista = tabs.map((t) => porTab.get(t)).filter((b) => b && !usados.has(b.dataset.tab));
    if (lista.length) grupo(id, nome, lista);
  });
  const resto = botoes.filter((b) => !usados.has(b.dataset.tab));
  if (resto.length) grupo('outras', 'Outras telas', resto);
  nav.replaceChildren(frag);
  nav.setAttribute('aria-label', 'Menu do sistema');

  // Busca de telas: mostra só os botões que batem e abre os grupos.
  const busca = document.createElement('label');
  busca.className = 'nav-search';
  busca.innerHTML = '<span class="sr-only">Buscar tela</span><input type="search" id="navBusca" placeholder="Buscar tela…" autocomplete="off">';
  nav.before(busca);
  const campo = busca.querySelector('input');
  const abertos = new Map();
  campo.addEventListener('input', () => {
    const q = norm(campo.value);
    nav.classList.toggle('is-filtering', Boolean(q));
    nav.querySelectorAll('.nav-group').forEach((d) => {
      if (q && !abertos.has(d)) abertos.set(d, d.open);
      let algum = false;
      d.querySelectorAll('button[data-tab]').forEach((b) => {
        const bate = !q || norm(`${b.textContent} ${d.querySelector('summary').textContent}`).includes(q);
        b.classList.toggle('nav-miss', !bate);
        if (bate && !b.hidden) algum = true;
      });
      d.classList.toggle('nav-miss', Boolean(q) && !algum);
      if (q) d.open = algum;
      else if (abertos.has(d)) { d.open = abertos.get(d); abertos.delete(d); }
    });
  });
  campo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      const b = [...nav.querySelectorAll('button[data-tab]')].find((x) => !x.hidden && !x.classList.contains('nav-miss') && x.offsetParent !== null);
      if (b) { ev.preventDefault(); b.click(); }
    } else if (ev.key === 'Escape' && campo.value) { campo.value = ''; campo.dispatchEvent(new Event('input')); }
  });

  // Rodapé: ícone nas duas ações da conta.
  header.querySelector('#changePw')?.insertAdjacentHTML('afterbegin', icone('chave'));
  header.querySelector('#logout')?.insertAdjacentHTML('afterbegin', icone('sair'));

  // Botão de menu (só aparece em telas estreitas).
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'nav-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'tabs');
  toggle.textContent = 'Menu';
  header.querySelector('.brand')?.after(toggle);
  const abrirMenu = (sim) => { header.classList.toggle('is-open', sim); toggle.setAttribute('aria-expanded', String(sim)); };
  toggle.addEventListener('click', () => abrirMenu(!header.classList.contains('is-open')));

  // Ao abrir uma tela (clique, atalho do mapa ou aba restaurada): abre o grupo dela e fecha o menu do celular.
  nav.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-tab]');
    if (!b) return;
    if (campo.value) { campo.value = ''; campo.dispatchEvent(new Event('input')); }
    b.closest('details')?.setAttribute('open', '');
    abrirMenu(false);
  });
  nav.querySelector('button.active')?.closest('details')?.setAttribute('open', '');
}
