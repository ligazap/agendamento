// Croft — navegação: fonte única (ADR-480).
// Daqui saem o menu lateral, a roda de módulos, a página de cada módulo, o Meu dia, a busca de telas, o Ctrl K, o caminho
// (breadcrumb), os "Relacionados", o filtro por perfil e as licenças. Uma tela nova entra aqui, numa das listas `filhas`.
//
// Modelo: seção → módulo → tela principal (aparece no menu e no cartão do módulo) → telas filhas (busca, página do módulo e
// Relacionados). Cada tela é um botão `data-tab` de index.html; `ir` leva filtros (ex.: agenda só de exames).
// Licença: os planos são cumulativos (cada um inclui o anterior). `plano` num módulo vale para as telas dele; uma tela pode
// pedir um plano maior. O plano do hospital vem de `licencas.plano` do /me; sem ele, vale PLANO_PADRAO.

export const PLANOS = [
  { id: 'clinicas', nome: 'Clínicas' },
  { id: 'hospitais', nome: 'Hospitais' },
  { id: 'hospitais_cc', nome: 'Hospitais com Centro Cirúrgico' },
  { id: 'hospitais_onco', nome: 'Hospitais Oncológicos' },
];
export const PLANO_PADRAO = 'hospitais_onco';

/** Seções do menu. `plana`: as telas do módulo aparecem direto sob o título (sem grupo recolhível). */
export const SECOES = [
  { id: 'inicio', nome: 'Início' },
  { id: 'atendimento', nome: 'Atendimento', plana: true },
  { id: 'clinico', nome: 'Clínico' },
  { id: 'logistica', nome: 'Apoio e logística' },
  { id: 'financeira', nome: 'Gestão financeira' },
  { id: 'config', nome: 'Configurações', perfis: ['admin'] },
];

const t = (nome, tab, filhas = [], extra = {}) => ({ nome, tab, filhas, ...extra });

// Checagens de segurança do exame (preparo, contraste, radiação…): ficam no Pré-Atendimento.
const SEGURANCA_EXAME = ['preparoconf', 'alergiacontraste', 'segurancarm', 'gestacaorad', 'anticoagulante', 'radiacaoacum', 'suspensaomed',
  'glicemiapet', 'sintomasresp', 'amamentacao', 'acessovenoso', 'vacinapet', 'plaquetas', 'claustrofobia', 'neutropenia', 'pesopet', 'oxigenio',
  'dialiseexame', 'termocontraste', 'dosecontraste', 'extravasamento', 'sensorglicose', 'marcapassorm', 'bariotc', 'iodoterapia', 'janelamenstrual',
  'tatuagemrm', 'cafeinaestresse', 'radiologistacontraste', 'jejumcrianca', 'validadepedido', 'hidratacaocontraste', 'protocoloexame', 'lateralidade',
  'preparointestinal', 'angiocoronaria', 'acompanhanterm', 'posprocedimento'];

// Regras da agenda (antes um grupo do menu): agora em Configurações › Agenda.
const REGRAS_AGENDA = ['cotas', 'overbooking', 'atrasos', 'acesso', 'preferencias', 'substituicao', 'regrasretorno', 'politicafaltas', 'prerequisitos',
  'acessibilidade', 'janelaagenda', 'motivoscancel', 'remarcacoes', 'intervalos', 'sessoes', 'documentos', 'vagasprotegidas', 'taxas', 'limitediario',
  'pontualidade', 'duplicidade', 'restricoes', 'janelaenvio', 'autprevia', 'avisosagenda', 'distribuicao', 'limitefuturo', 'lembretedia', 'lembreteescalonado', 'pesquisawhatsapp', 'prazocancel',
  'liberacaoauto', 'demanda', 'ofertacascata', 'bloqueiodebito', 'precaucaosala', 'limitesclinicos', 'jejumhora', 'contrasterenal', 'latexsala',
  'pesoequip', 'jejumdiabetico', 'salaespera', 'sedacao', 'recuperacao', 'ordemexames', 'horachegada', 'radiofarmaco', 'quimiopet', 'captacaopet',
  'protesemamaria'];

/** Módulos. `roda`: aparece como círculo na tela inicial (os 11 da roda, nesta ordem a partir do topo, no sentido horário). */
export const MODULOS = [
  { id: 'inicio', nome: 'Início', icone: 'casa', secao: 'inicio', plano: 'clinicas', telas: [
    // Início (ADR-523): a roda de módulos é a página inicial, com os alertas do dia em cima; o Meu dia tem página própria (#/meu-dia).
    t('Início', 'inicio', [], { desc: 'Os módulos do sistema e os alertas do dia.' }),
    t('Meu dia', 'meudia', [], { desc: 'Indicadores do dia do seu perfil e a carga da agenda na semana.' }),
    t('Painel por área', 'hubdash', [], { desc: 'Números-chave de cada área num só lugar: agendamentos, assistência, exames e repasse médico.' }),
  ] },
  { id: 'atendimento', nome: 'Atendimento', icone: 'agenda', secao: 'atendimento', plano: 'clinicas', roda: true,
    descricao: 'Porta de entrada do paciente: agenda, recepção, fila e relacionamento.', telas: [
      t('Agenda', 'agenda', ['novo', 'agendasemana', 'pacientes', 'agendaprof', 'calendario', 'mapaocupacao', 'sobreaviso', 'reservas', 'remarcacao', 'retornos',
        'trocahorario', 'cedervaga', 'antecipacao', 'series', 'grupos', 'mutirao', 'familia', 'convites', 'respostaszap', 'mensagensportal', 'avisoatraso', 'atrasomedico', 'faltosos',
        'reativacao', 'checkout', 'teleconsulta', 'portal', 'interconsulta', 'segundaopiniao', 'prazoclinico', 'consultaresultado', 'resultadosler', 'valorcritico', 'posalta',
        'gradeagenda', 'simagenda', 'fechamentodia', 'semdesfecho', 'contingencia', 'quadrohorarios', 'gradesociosas', 'legendas'],
      { desc: 'Agenda do dia com confirmação, check-in, falta e cancelamento; grade, quadro de horários, fechamento do dia e plano para queda de internet.' }),
      t('Paciente', 'pacientes', ['internacao', 'transferencias', 'obitos', 'acompanhante', 'precadastro', 'cadincompletos', 'totens', 'duplicados', 'carteirinhas', 'aniversariantes', 'qualidadecad', 'origempac', 'carencias', 'docsatend', 'atualcadastro'], { plano: 'hospitais', desc: 'Cadastro e busca de pacientes, internação, acompanhantes e óbitos.' }),
      t('Recepção', 'guiches', ['balcao', 'permanencia', 'esperahora', 'passagemturno', 'escalaguiches', 'presencamedicos', 'filacaixa', 'prodrecepcao', 'kitprimeira', 'ligrecebidas', 'modelosmsg', 'mapasalas', 'pendamanha'], { plano: 'hospitais', desc: 'Operação do balcão: guichês, senhas, permanência, passagem de turno e produtividade da recepção.' }),
      t('SAC', 'sac', ['ligacoes'], { desc: 'Ouvidoria com protocolo e prazo, resposta, reabertura e pesquisa de satisfação.' }),
      t('Visitas', 'visitas', [], { desc: 'Portaria: visitantes e acompanhantes com crachá, limites e restrições por paciente.' }),
      t('Classificação de Risco / Triagem', 'pa', [], { desc: 'Cor por gravidade com tempo-alvo; o sistema eleva a cor em neutropenia febril, sepse e hipóxia.' }),
      t('Pré-Atendimento', 'precheckin', ['preconsulta', 'confirmacao', 'responsaveis', 'transporte', ...SEGURANCA_EXAME],
        { desc: 'Pré-check-in, pré-consulta, confirmação e as checagens de segurança antes do exame.' }),
      t('Fila de Espera', 'fila', ['regulacao', 'pedidosencaixe', 'chamada', 'filavirtual', 'semhora', 'naochegaram', 'cortesias', 'avisosfila', 'faltashora', 'encerrarfila', 'recadossala', 'esperaprioritarios', 'desistenciasfila'], { desc: 'Pacientes aguardando vaga, encaixes, chamada, fila virtual, prioridades e avisos.' }),
    ] },
  { id: 'assistencial', nome: 'Assistencial', icone: 'coracao', secao: 'clinico', plano: 'clinicas', roda: true,
    descricao: 'Cuidado direto ao paciente: atendimento médico, enfermagem, internação crítica e prontuário.', telas: [
      t('Prontuário Eletrônico (PEP)', 'prontuario', ['planoalta', 'sintomas', 'tabagismo'], { desc: 'Alergias, problemas por CID-10, evoluções SOAP assinadas e linha do tempo.' }),
      t('Consultório Médico', 'consultorio', ['atestados', 'receitas', 'encaminhamentos', 'pedidosexame', 'relmedicos', 'sumarios', 'encaminhadores', 'fichasesp'],
        { desc: 'A área do médico para a consulta: fila do consultório, evolução SOAP, sinais vitais, os documentos (atestado, receita, encaminhamento, pedido de exames, relatório, sumário de alta) e a conclusão do atendimento.' }),
      t('Pronto-Atendimento', 'pa', ['portaagulha'], { desc: 'Urgência: chegada, classificação de risco, sepse com antibiótico em 60 min e desfecho.' }),
      t('Enfermagem', 'enfermagem', ['beiraleito', 'feridas', 'aprazamento', 'balancohidrico', 'glasgow', 'news', 'sondavesical', 'puncaovenosa', 'contencao', 'transporteinterno', 'escala'],
        { desc: 'Sinais vitais, checagem à beira do leito, escalas, balanço hídrico, acesso venoso periférico e escala de plantão.' }),
      t('Paciente Internado', 'visitadiaria', ['trombose', 'sepse', 'glicemia'], { plano: 'hospitais', desc: 'Visita diária com as metas, prevenção de trombose, protocolo de sepse e glicemia.' }),
      t('Prescrição Eletrônica', 'aprazamento', ['segprescricao', 'parenteral'], { desc: 'Aprazamento da medicação, alergias e interações e nutrição parenteral.' }),
      t('Dimensionamento da Enfermagem', 'dimensionamento', [], { plano: 'hospitais', desc: 'Grau de cuidado de cada internado e a equipe necessária, comparada com a escala.' }),
      t('Reabilitação', 'reabilitacao', [], { desc: 'Fisioterapia, fonoaudiologia e terapia ocupacional: avaliação, metas, sessões e reavaliação.' }),
      t('Check-up', 'checkup', [], { desc: 'Pacotes de exames com consulta de devolutiva e preço fechado.' }),
      t('Home Care', 'homecare', [], { desc: 'Atendimento domiciliar: elegibilidade, plano de visitas, evolução e insumos.' }),
      t('Centro Cirúrgico', 'cirurgico', ['preparocirurgia', 'prehabilitacao', 'materialcirurgia', 'cirurgiasegura', 'anestesia', 'desccirurgica', 'implantes', 'filacirurgica', 'posoperatorio', 'aproveitacc'], { plano: 'hospitais_cc', desc: 'Mapa cirúrgico por sala, preparo, cirurgia segura, anestesia, descrição com implantes, fila, pós-operatório e aproveitamento das salas.' }),
      t('UTI / Terapia Intensiva', 'leitos', ['ventilacao', 'morteencefalica'], { plano: 'hospitais_cc', ir: { bedKind: 'uti' }, desc: 'Leitos de UTI, ventilação mecânica e protocolo de morte encefálica.' }),
    ] },
  { id: 'oncologia', nome: 'Oncologia', icone: 'fita', secao: 'clinico', plano: 'hospitais_onco', roda: true,
    descricao: 'Linha de cuidado oncológica: quimioterapia, radioterapia, estadiamento e navegação.', telas: [
      t('Quimioterapia', 'quimio', ['quimiooral', 'ligaquimio', 'dosequimio', 'altocusto', 'frascos', 'ciclos', 'manipulacao', 'consentimento', 'toxicidade', 'antiemese', 'gcsf', 'dessens', 'lise', 'hepatiteb', 'khorana',
        'qtc', 'irae', 'cardio', 'profilaxia', 'ossea', 'g8'], { desc: 'Prescrição por superfície corporal, peso ou AUC, ciclos, manipulação e toxicidade.' }),
      t('Radioterapia', 'radioterapia', [], { desc: 'Planos de tratamento (dose, frações, CID) com as sessões no acelerador.' }),
      t('Central de Infusão', 'infusao', [], { desc: 'Mapa das poltronas em uso no dia, com protocolo, status e validação farmacêutica.' }),
      t('Reunião multidisciplinar', 'reuniao', ['rhc', 'sobrevida', 'biomarcadores', 'recist', 'marcadores', 'oncogenetica', 'pesquisa', 'rastreamento'],
        { desc: 'Tumor board, estadiamento e RHC, biomarcadores, resposta RECIST e pesquisa clínica.' }),
      t('Navegação do paciente', 'navegacao', ['paliativos', 'dor', 'distress', 'servicosocial', 'qualidadevida', 'cuidador', 'fertilidade', 'sobrevivencia', 'linfedema'],
        { desc: 'Navegação, cuidados paliativos, dor, distress, serviço social, oncofertilidade e sobrevivência.' }),
      t('Segurança do tratamento', 'conciliacao', ['farmacovigilancia', 'riscos', 'cateteres'], { desc: 'Conciliação medicamentosa, farmacovigilância, escalas de risco e cateteres.' }),
    ] },
  { id: 'sadt', nome: 'SADT', icone: 'microscopio', secao: 'clinico', plano: 'clinicas', roda: true,
    descricao: 'Serviços de apoio ao diagnóstico e terapia: exames, laboratório e laudos.', telas: [
      t('Exames (Imagem e Análises Clínicas)', 'examesdia', ['exameinterrompido', 'repeticaoimagem', 'exameanterior', 'copiaimagens', 'doseexame', 'lotecontraste',
        'reacaocontraste', 'densidademamaria', 'tecnicohabilitado', 'transdutor', 'helio', 'aquecedor'],
      { desc: 'Worklist dos exames do dia por situação, com sala e equipamento; contraste, dose e qualidade da imagem.' }),
      t('Laboratório', 'laboratorio', ['controlequalidade', 'geladeira'], { desc: 'Pedido, coleta, resultados com referência e valor crítico comunicado.' }),
      t('Gestão de Laudos', 'laudos', ['laudourgente', 'duplaleitura', 'achadoincidental', 'distribuicaolaudos', 'retificacaolaudo', 'revisaopares', 'tempolaudo', 'laudoportal'],
        { desc: 'Fila dos exames realizados, prazo por modalidade, achado crítico e entrega.' }),
      t('Imunização', 'imunizacao', [], { desc: 'Lotes e validade, esquema vacinal, carteira e rede de frio.' }),
      t('Anatomia Patológica', 'patologia', ['correlacaoradpat'], { plano: 'hospitais', desc: 'Biópsias e peças da coleta ao laudo, com prazos.' }),
      t('Banco de Sangue', 'sangue', [], { plano: 'hospitais', desc: 'Agência transfusional: bolsas, compatibilidade, transfusão e hemovigilância.' }),
      t('Hemodiálise', 'hemodialise', [], { plano: 'hospitais', desc: 'Diálise crônica: escala por turno, máquinas, sessões e Kt/V.' }),
      t('Transplantes', 'transplantes', [], { plano: 'hospitais', desc: 'Lista de espera, ofertas, transplante e seguimento do enxerto.' }),
      t('Radioproteção e Medicina Nuclear', 'dosimetro', ['epiradiologico', 'gestante', 'treinamentorp', 'levantamento', 'simulado', 'rejeito', 'geradortc',
        'ativimetro', 'contaminacao', 'fontesseladas', 'purezarq', 'maospes', 'preparoiodo', 'doseadm', 'dosepediatrica', 'lutecio', 'altarad', 'cnen'],
      { plano: 'hospitais', desc: 'Dosímetros, aventais, rejeito radioativo, radiofármacos, terapia com Lu-177 e autorizações CNEN.' }),
    ] },
  { id: 'hotelaria', nome: 'Hotelaria', icone: 'cama', secao: 'logistica', plano: 'hospitais', roda: true,
    descricao: 'Estrutura de acolhimento: leitos, limpeza, rouparia e alimentação.', telas: [
      t('Gestão de Leitos', 'leitos', ['reinternacao'], { desc: 'Mapa de leitos do dia (livres, reservados e ocupados) e reinternação em 30 dias.' }),
      t('Higienização', 'higienizacao', [], { desc: 'Limpeza terminal e concorrente com checklist.' }),
      t('Nutrição', 'nutricao', [], { desc: 'Avaliação nutricional, metas e prescrição dietética.' }),
      t('Rouparia', 'rouparia', [], { desc: 'Enxoval por setor, lavanderia, relave e baixas.' }),
      t('Conforto e Dietas', 'conforto', [], { desc: 'Cardápio, mapa de dietas, jejum e pedidos de conforto.' }),
    ] },
  { id: 'apoio', nome: 'Apoio', icone: 'escudo', secao: 'logistica', plano: 'hospitais', roda: true,
    descricao: 'Serviços que sustentam a operação: qualidade, segurança, manutenção e equipe.', telas: [
      t('Comunicação', 'equipe', ['rotina', 'engaja'], { desc: 'Mural e plantão, rotina do setor, ideias e clima.' }),
      t('Controle de Infecção (CCIH)', 'ccih', ['hemocultura', 'notificacao'], { desc: 'Antimicrobianos, vigilância de IRAS, hemoculturas e notificação compulsória.' }),
      t('Segurança do Paciente', 'seguranca', [], { desc: 'Notificação de incidentes, análise de causa e plano de ação.' }),
      t('Qualidade / Acreditação', 'docqual', ['educacao'], { desc: 'Documentos, comissões e educação continuada.' }),
      t('SOS / Emergência Interna', 'sos', [], { desc: 'Códigos de emergência, cronologia da parada e carrinho.' }),
      t('Manutenção', 'manutencao', ['gases', 'gerador', 'aguahd', 'potabilidade', 'pmoc', 'pragas', 'extintores', 'residuos'],
        { desc: 'Ordens de serviço, preventivas, utilidades, resíduos e brigada.' }),
      t('SAME', 'same', ['assinaturas', 'lgpd'], { desc: 'Arquivo de prontuários, assinaturas e LGPD.' }),
      t('Serviços internos', 'servicos', ['gestaoadm', 'facilidades', 'pertences', 'voluntarios', 'terceiros', 'apoiogeral', 'utilidades'],
        { desc: 'Chamados internos, gestão administrativa, estacionamento, pertences e voluntariado.' }),
      t('Saúde ocupacional', 'saudeocupacional', ['acidentebiologico'], { desc: 'Exames da equipe e acidentes com material biológico.' }),
      t('CME', 'cme', [], { plano: 'hospitais_cc', desc: 'Cargas, indicadores, validade e kit rastreado até o paciente.' }),
    ] },
  { id: 'suprimentos', nome: 'Suprimentos', icone: 'caixa', secao: 'logistica', plano: 'hospitais', roda: true,
    descricao: 'Abastecimento do hospital: estoque, farmácia, compras e OPME.', telas: [
      t('Estoque', 'estoque', ['estoqueunidades'], { desc: 'Saldo, reservas por agendamento, alertas de mínimo e validade e material entre unidades.' }),
      t('Farmácia', 'validacaofarmacia', ['recolhimentos'], { desc: 'Fila das infusões pendentes de validação farmacêutica, alertas de estoque e lotes recolhidos.' }),
      t('Medicamentos controlados', 'controlados', [], { desc: 'Livro da Portaria 344 por lote, com perdas, segunda conferência e impressão.' }),
      t('Compras', 'compras', [], { desc: 'O que comprar, quanto e até quando, pelo consumo e pela agenda; pedido, aprovação e recebimento.' }),
      t('Licitações', 'licitacoes', [], { desc: 'Cotação, pregão, contratos e execução.' }),
      t('Consignados / OPME', 'estoque', [], { plano: 'hospitais_cc', ir: { stockCat: 'opme' }, desc: 'Órteses, próteses e materiais especiais por cirurgia.' }),
    ] },
  { id: 'faturamento', nome: 'Faturamento', icone: 'recibo', secao: 'financeira', plano: 'clinicas', roda: true,
    descricao: 'Da autorização à cobrança: convênios, particular, SUS e glosas.', telas: [
      t('Painel do Faturamento', 'fatpainel', ['margem', 'orcamentos', 'nfse'], { desc: 'Visão do faturamento, margem por convênio, orçamentos e NFS-e.' }),
      t('Tabela de Valores', 'precos', [], { desc: 'Preços de consultas, exames, cirurgias, taxas, materiais e pacotes, por tabela e unidade, com reajuste e planilha.' }),
      t('Convênio e Particular', 'financeiro', [], { desc: 'Situação financeira de cada agendamento.' }),
      t('Gestão de Autorizações', 'financeiro', [], { ir: { finStatus: 'pendente_autorizacao' }, desc: 'Agendamentos aguardando autorização do convênio.' }),
      t('Recurso de Negativa', 'recursonegativa', [], { desc: 'Autorização negada pelo convênio: recurso, prazo e resposta.' }),
      t('Administração de Contratos', 'convenios', [], { desc: 'Convênios, planos e tabela de cobertura.' }),
      t('Auditoria de Contas', 'contasaud', [], { desc: 'Conferência das contas antes do envio ao convênio.' }),
      t('Glosas e Recursos', 'glosas', ['glanalise'], { desc: 'Glosas do demonstrativo, prazo de recurso e valor recuperado.' }),
      t('SUS APAC', 'apac', [], { desc: 'APAC: solicitação, autorização, produção e CSV para o SIA.' }),
      t('SUS BPA', 'bpa', [], { desc: 'Produção ambulatorial do SUS por competência.' }),
      t('SUS AIH', 'aih', [], { plano: 'hospitais', desc: 'AIH, internação e alta, lote por competência e retorno do SIH.' }),
    ] },
  { id: 'financeiro', nome: 'Financeiro', icone: 'moedas', secao: 'financeira', plano: 'clinicas', roda: true,
    descricao: 'Caixa do hospital: pagar, receber, bancos e repasses.', telas: [
      t('Tesouraria', 'tesouraria', ['caixaperiodo', 'dmed'], { desc: 'Caixa da recepção: turnos, recebimento, sangria e fechamento.' }),
      t('Adiantamento do paciente', 'adiantamento', [], { desc: 'Paciente paga adiantado no caixa e fica com saldo; depois o saldo abate uma conta particular em aberto.' }),
      t('Orçamento avulso', 'orcavulso', [], { desc: 'Orçamento rápido para quem ainda não é paciente; editável enquanto aberto, com impressão e atalho para agendar.' }),
      t('Contas a Pagar', 'contas', [], { desc: 'Títulos, parcelas, vencidos e pagamentos.' }),
      t('Contas a Receber', 'cobranca', [], { desc: 'Cobranças de particular e acompanhamento.' }),
      t('Retorno de Convênio', 'retorno', [], { desc: 'Demonstrativos de pagamento e saldo a receber por convênio.' }),
      t('Controle Bancário', 'banco', ['cartoes'], { desc: 'Contas, extrato e conciliação; recebíveis de cartão.' }),
      t('Fluxo de Caixa', 'fluxo', [], { desc: 'Entradas e saídas realizadas e previstas, saldo dia a dia.' }),
      t('Repasses Médicos', 'honorarios', ['comissoes', 'prodprof'], { desc: 'Honorários e comissões por profissional.' }),
      t('Repasse por eixo', 'repasseeixos', [], { desc: 'Visão analítica do repasse médico por forma de recebimento (crédito/cartão), por profissional e por convênio.' }),
    ] },
  { id: 'controladoria', nome: 'Controladoria', icone: 'balanca', secao: 'financeira', plano: 'hospitais', roda: true,
    descricao: 'Controle econômico: contabilidade, custos, orçamento e patrimônio.', telas: [
      t('Contabilidade', 'contabilidade', [], { desc: 'Plano de contas, lançamentos, balancete, DRE e balanço.' }),
      t('Custos', 'custos', ['custopaciente'], { desc: 'Centros de custo, rateio, custo por procedimento e custo por paciente.' }),
      t('Orçamento', 'orcamento', [], { desc: 'Planejado x realizado por centro de custo.' }),
      t('Patrimônio', 'patrimonio', [], { desc: 'Bens, depreciação, transferência e inventário.' }),
      t('Projetos de Investimento', 'investimentos', [], { desc: 'VPL, TIR e payback; desembolsos e pós-avaliação.' }),
    ] },
  { id: 'gerencial', nome: 'Gerencial', icone: 'grafico', secao: 'financeira', plano: 'clinicas', roda: true,
    descricao: 'Visão de gestão: estratégia, indicadores e relatórios.', telas: [
      t('Indicadores Hospitalares', 'indicadores', ['comparaunidades', 'comissaoobitos', 'revisaoprontuarios', 'credenciamento'], { desc: 'Ocupação, absenteísmo, cancelamentos, comparação entre unidades e comissões.' }),
      t('Relatórios', 'relatorios', [], { desc: 'Agenda, faltas, financeiro e estoque por período, em CSV.' }),
      t('Planejamento Estratégico', 'planejamento', [], { desc: 'Planos de ação 5W2H com responsável e prazos.' }),
      t('BSC - Balanced Scorecard', 'bsc', [], { desc: 'Mapa estratégico com indicadores, meta e farol.' }),
    ] },
  { id: 'cfg_agenda', nome: 'Agenda', icone: 'ajustes', secao: 'config', plano: 'clinicas', perfis: ['admin'],
    descricao: 'Regras que valem para a agenda em todos os canais.', telas: [
      t('Feriados e Bloqueios', 'bloqueios', [], { desc: 'Feriados e bloqueios de sala, equipamento ou profissional.' }),
      t('Regras da agenda', 'janelaagenda', REGRAS_AGENDA.filter((x) => x !== 'janelaagenda'), { desc: 'Janela, cotas, overbooking, faltas, retornos, preparo e limites clínicos.' }),
    ] },
  { id: 'cfg_acesso', nome: 'Acesso', icone: 'chave', secao: 'config', plano: 'clinicas', perfis: ['admin'],
    descricao: 'Quem entra no sistema e o que fez.', telas: [
      t('Usuários e Acessos', 'usuarios', ['acessospep', 'auditoria', 'importar', 'copiaseg', 'webhooks'], { desc: 'Logins, papéis, duas etapas, quem acessou o prontuário, trilha de auditoria, importação por planilha, cópia de segurança e integrações.' }),
    ] },
  { id: 'cfg_unidades', nome: 'Unidades', icone: 'predio', secao: 'config', plano: 'clinicas', perfis: ['admin'],
    descricao: 'As unidades da clínica, suas salas e quem acessa cada uma.', telas: [
      t('Unidades', 'unidades', [], { desc: 'Incluir e editar unidades, salas, equipamentos e leitos, e escolher quem acessa cada uma.' }),
    ] },
  { id: 'cfg_licencas', nome: 'Licenças', icone: 'cadeado', secao: 'config', plano: 'clinicas', perfis: ['admin'],
    descricao: 'Plano contratado e módulos ativos.', telas: [
      t('Licenças', 'licencas', [], { desc: 'Plano contratado e módulos ativos do hospital.' }),
    ] },
];

/** Filtro por perfil (roda e menu): destaca os módulos que cada um mais usa. Médico e Gestor ainda não são papéis de login. */
export const PERFIS = [
  { id: 'todos', nome: 'Todos', modulos: null },
  { id: 'recepcao', nome: 'Recepção', modulos: ['atendimento', 'hotelaria', 'faturamento'] },
  { id: 'medico', nome: 'Médico', modulos: ['assistencial', 'oncologia', 'sadt', 'atendimento'] },
  { id: 'farmacia', nome: 'Farmácia', modulos: ['suprimentos', 'oncologia', 'sadt', 'assistencial'] },
  { id: 'faturamento', nome: 'Faturamento', modulos: ['faturamento', 'financeiro', 'controladoria'] },
  { id: 'gestor', nome: 'Gestor', modulos: ['gerencial', 'controladoria', 'financeiro', 'hotelaria'] },
  { id: 'suporte', nome: 'Suporte', modulos: null },
  { id: 'admin', nome: 'Administrador', modulos: null },
];

/** Telas que se puxam umas às outras no bloco "Relacionados" (além da tela-mãe e das irmãs). */
export const RELACOES = [
  ['agenda', 'fila', 'pedidosencaixe'],
  ['fatpainel', 'glosas', 'retorno'],
  ['comparaunidades', 'unidades', 'prodprof', 'fatpainel'],
  ['glosas', 'glanalise', 'retorno', 'contasaud'],
  ['estoque', 'compras', 'controlados', 'recolhimentos', 'estoqueunidades'],
  ['dimensionamento', 'escala', 'leitos'],
  ['visitadiaria', 'news', 'planoalta', 'leitos'],
  ['sepse', 'news', 'hemocultura', 'ccih'],
  ['glicemia', 'visitadiaria', 'parenteral', 'aprazamento'],
  ['materialcirurgia', 'cirurgico', 'preparocirurgia', 'estoque'],
  ['prehabilitacao', 'preparocirurgia', 'nutricao', 'tabagismo'],
  ['trombose', 'aprazamento', 'visitadiaria'],
  ['posoperatorio', 'ccih', 'reinternacao', 'desccirurgica'],
  ['aproveitacc', 'preparocirurgia', 'cirurgico'],
  ['reabilitacao', 'linfedema', 'homecare'],
  ['quimio', 'radioterapia', 'reuniao', 'ciclos'],
  ['pa', 'prontuario', 'leitos'],
  ['pacientes', 'agenda', 'internacao'],
  ['contas', 'fluxo', 'banco'],
  ['laboratorio', 'laudos', 'valorcritico'],
];

// ------------------------------------------------------------------ consultas (sem DOM)
const nivel = (plano) => Math.max(0, PLANOS.findIndex((p) => p.id === plano));
export const nomePlano = (plano) => PLANOS.find((p) => p.id === plano)?.nome ?? plano;
export const SECAO = Object.fromEntries(SECOES.map((s) => [s.id, s]));
export const MODULO = Object.fromEntries(MODULOS.map((m) => [m.id, m]));
/** Ordem na roda, no sentido horário a partir do topo (Oncologia entre Assistencial e SADT). */
const ORDEM_RODA = ['sadt', 'hotelaria', 'apoio', 'suprimentos', 'faturamento', 'financeiro', 'controladoria', 'gerencial', 'atendimento', 'assistencial', 'oncologia'];
export const RODA = ORDEM_RODA.map((id) => MODULOS.find((m) => m.id === id && m.roda)).filter(Boolean);

/**
 * Todas as entradas navegáveis: telas principais e filhas, com módulo, plano efetivo e caminho.
 * `nome` das filhas vem do rótulo do botão em index.html (`rotulo(tab)`), o mesmo usado na tela.
 */
export function entradas(rotulo = (tab) => tab) {
  const lista = [];
  for (const m of MODULOS) {
    m.telas.forEach((p, i) => {
      const plano = p.plano ?? m.plano;
      const base = { modulo: m, secao: SECAO[m.secao], plano, perfis: m.perfis ?? null };
      lista.push({ ...base, id: `${m.id}:${i}`, nome: p.nome, tab: p.tab, ir: { tab: p.tab, ...(p.ir ?? {}) }, desc: p.desc ?? '', principal: true, tela: p, rota: p.rota });
      for (const f of p.filhas) lista.push({ ...base, id: `${m.id}:${i}:${f}`, nome: rotulo(f), tab: f, ir: { tab: f }, desc: '', principal: false, mae: p });
    });
  }
  return lista;
}

/** Plano do hospital lido do /me (`licencas.plano`); sem cadastro, o padrão. */
export function planoDoHospital(me) {
  const p = me?.licencas?.plano;
  return PLANOS.some((x) => x.id === p) ? { plano: p, fonte: 'cadastro' } : { plano: PLANO_PADRAO, fonte: 'padrao' };
}

export const contratado = (plano, planoHospital) => nivel(plano) <= nivel(planoHospital);

/** Planos que incluem um plano mínimo (para mostrar "Disponível nos planos…"). */
export const planosQueIncluem = (plano) => PLANOS.filter((p) => nivel(p.id) >= nivel(plano)).map((p) => p.nome);
