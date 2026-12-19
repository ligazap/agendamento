// Gerado por web/scripts/telas-legadas.py a partir do menu do front atual. Não edite à mão.
import type { Papel } from './papeis';

export interface TelaLegada { tab: string; rotulo: string; grupo: string; papeis?: Papel[] }

export const TELAS_LEGADAS: TelaLegada[] = [
  {
    "tab": "agenda",
    "rotulo": "Agenda",
    "grupo": "Atendimento"
  },
  {
    "tab": "pacientes",
    "rotulo": "Pacientes",
    "grupo": "Atendimento"
  },
  {
    "tab": "novo",
    "rotulo": "Novo agendamento",
    "grupo": "Atendimento"
  },
  {
    "tab": "estoque",
    "rotulo": "Estoque",
    "grupo": "Suprimentos"
  },
  {
    "tab": "financeiro",
    "rotulo": "Financeiro",
    "grupo": "Faturamento"
  },
  {
    "tab": "tesouraria",
    "rotulo": "Caixa",
    "grupo": "Financeiro",
    "papeis": [
      "recepcao",
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "apac",
    "rotulo": "SUS APAC",
    "grupo": "Faturamento"
  },
  {
    "tab": "aih",
    "rotulo": "SUS AIH",
    "grupo": "Faturamento"
  },
  {
    "tab": "bpa",
    "rotulo": "SUS BPA",
    "grupo": "Faturamento",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "fatpainel",
    "rotulo": "Painel do faturamento",
    "grupo": "Faturamento",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "glosas",
    "rotulo": "Glosas",
    "grupo": "Faturamento",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "glanalise",
    "rotulo": "Análise de glosas",
    "grupo": "Faturamento",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "margem",
    "rotulo": "Margem por convênio",
    "grupo": "Faturamento",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "retorno",
    "rotulo": "Retorno de convênio",
    "grupo": "Financeiro",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "convenios",
    "rotulo": "Convênios",
    "grupo": "Faturamento",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "contas",
    "rotulo": "Contas a pagar",
    "grupo": "Financeiro",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "honorarios",
    "rotulo": "Honorários médicos",
    "grupo": "Financeiro",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "comissoes",
    "rotulo": "Comissões",
    "grupo": "Financeiro",
    "papeis": [
      "recepcao",
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "orcamentos",
    "rotulo": "Orçamentos",
    "grupo": "Faturamento",
    "papeis": [
      "recepcao",
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "atestados",
    "rotulo": "Atestados",
    "grupo": "Assistencial",
    "papeis": [
      "recepcao",
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "receitas",
    "rotulo": "Receitas",
    "grupo": "Assistencial",
    "papeis": [
      "recepcao",
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "encaminhamentos",
    "rotulo": "Encaminhamentos",
    "grupo": "Assistencial"
  },
  {
    "tab": "pedidosexame",
    "rotulo": "Pedidos de exame",
    "grupo": "Assistencial"
  },
  {
    "tab": "relmedicos",
    "rotulo": "Relatórios médicos",
    "grupo": "Assistencial"
  },
  {
    "tab": "fluxo",
    "rotulo": "Fluxo de caixa",
    "grupo": "Financeiro",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "banco",
    "rotulo": "Bancos",
    "grupo": "Financeiro",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "cartoes",
    "rotulo": "Cartões",
    "grupo": "Financeiro",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "cobranca",
    "rotulo": "Cobrança",
    "grupo": "Financeiro",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "dmed",
    "rotulo": "DMED",
    "grupo": "Financeiro",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "nfse",
    "rotulo": "NFS-e",
    "grupo": "Faturamento",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "contabilidade",
    "rotulo": "Contabilidade",
    "grupo": "Controladoria",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "custos",
    "rotulo": "Custos",
    "grupo": "Controladoria",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "orcamento",
    "rotulo": "Orçamento",
    "grupo": "Controladoria",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "patrimonio",
    "rotulo": "Patrimônio",
    "grupo": "Controladoria",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "contasaud",
    "rotulo": "Auditoria de contas",
    "grupo": "Faturamento",
    "papeis": [
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "compras",
    "rotulo": "Compras",
    "grupo": "Suprimentos",
    "papeis": [
      "farmacia",
      "admin"
    ]
  },
  {
    "tab": "fila",
    "rotulo": "Fila de espera",
    "grupo": "Atendimento"
  },
  {
    "tab": "retornos",
    "rotulo": "Retornos",
    "grupo": "Atendimento"
  },
  {
    "tab": "chamada",
    "rotulo": "Chamada",
    "grupo": "Atendimento"
  },
  {
    "tab": "sintomas",
    "rotulo": "Sintomas",
    "grupo": "Assistencial"
  },
  {
    "tab": "faltosos",
    "rotulo": "Faltosos",
    "grupo": "Atendimento"
  },
  {
    "tab": "confirmacao",
    "rotulo": "Confirmação ativa",
    "grupo": "Atendimento"
  },
  {
    "tab": "remarcacao",
    "rotulo": "Remarcação em lote",
    "grupo": "Atendimento"
  },
  {
    "tab": "transporte",
    "rotulo": "Transporte",
    "grupo": "Atendimento"
  },
  {
    "tab": "ciclos",
    "rotulo": "Ciclos de QT",
    "grupo": "Assistencial"
  },
  {
    "tab": "filacirurgica",
    "rotulo": "Fila cirúrgica",
    "grupo": "Atendimento"
  },
  {
    "tab": "series",
    "rotulo": "Sessões recorrentes",
    "grupo": "Atendimento"
  },
  {
    "tab": "cotas",
    "rotulo": "Cotas de vagas",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "overbooking",
    "rotulo": "Overbooking",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "grupos",
    "rotulo": "Grupos",
    "grupo": "Atendimento"
  },
  {
    "tab": "atrasos",
    "rotulo": "Atrasos",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "acesso",
    "rotulo": "Acesso à agenda",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "preferencias",
    "rotulo": "Preferências",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "pedidosencaixe",
    "rotulo": "Pedidos de encaixe",
    "grupo": "Atendimento"
  },
  {
    "tab": "substituicao",
    "rotulo": "Substituição",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "reservas",
    "rotulo": "Reservas de vaga",
    "grupo": "Atendimento"
  },
  {
    "tab": "calendario",
    "rotulo": "Calendário do profissional",
    "grupo": "Atendimento"
  },
  {
    "tab": "interconsulta",
    "rotulo": "Interconsulta",
    "grupo": "Atendimento"
  },
  {
    "tab": "mapaocupacao",
    "rotulo": "Mapa de ocupação",
    "grupo": "Atendimento"
  },
  {
    "tab": "regrasretorno",
    "rotulo": "Regras de retorno",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "politicafaltas",
    "rotulo": "Política de faltas",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "prerequisitos",
    "rotulo": "Pré-requisitos",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "acessibilidade",
    "rotulo": "Acessibilidade",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "janelaagenda",
    "rotulo": "Janela de agendamento",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "motivoscancel",
    "rotulo": "Motivos de cancelamento",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "remarcacoes",
    "rotulo": "Limite de remarcações",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "responsaveis",
    "rotulo": "Responsáveis",
    "grupo": "Atendimento"
  },
  {
    "tab": "consultaresultado",
    "rotulo": "Consulta de resultado",
    "grupo": "Atendimento"
  },
  {
    "tab": "precheckin",
    "rotulo": "Pré-check-in",
    "grupo": "Atendimento"
  },
  {
    "tab": "intervalos",
    "rotulo": "Intervalo entre exames",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "sessoes",
    "rotulo": "Sessões autorizadas",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "documentos",
    "rotulo": "Documentos exigidos",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "obitos",
    "rotulo": "Registro de óbito",
    "grupo": "Atendimento"
  },
  {
    "tab": "vagasprotegidas",
    "rotulo": "Vagas protegidas",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "semhora",
    "rotulo": "Sem hora marcada",
    "grupo": "Atendimento"
  },
  {
    "tab": "taxas",
    "rotulo": "Taxa de falta",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "posprocedimento",
    "rotulo": "Orientações pós-procedimento",
    "grupo": "Atendimento"
  },
  {
    "tab": "limitediario",
    "rotulo": "Limite diário",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "reativacao",
    "rotulo": "Reativação de pacientes",
    "grupo": "Atendimento"
  },
  {
    "tab": "pontualidade",
    "rotulo": "Pontualidade",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "duplicidade",
    "rotulo": "Duplicidade",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "restricoes",
    "rotulo": "Restrição de idade e sexo",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "mutirao",
    "rotulo": "Mutirão",
    "grupo": "Atendimento"
  },
  {
    "tab": "checkout",
    "rotulo": "Check-out",
    "grupo": "Atendimento"
  },
  {
    "tab": "janelaenvio",
    "rotulo": "Janela de envio",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "autprevia",
    "rotulo": "Autorização prévia",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "avisosagenda",
    "rotulo": "Avisos da agenda",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "distribuicao",
    "rotulo": "Distribuição equilibrada",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "limitefuturo",
    "rotulo": "Limite de marcações",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "lembretedia",
    "rotulo": "Lembrete do dia",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "prazocancel",
    "rotulo": "Prazo para cancelar",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "liberacaoauto",
    "rotulo": "Liberação automática",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "filavirtual",
    "rotulo": "Fila virtual",
    "grupo": "Atendimento"
  },
  {
    "tab": "demanda",
    "rotulo": "Previsão de demanda",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "ofertacascata",
    "rotulo": "Oferta em cascata",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "familia",
    "rotulo": "Agendamento em família",
    "grupo": "Atendimento"
  },
  {
    "tab": "convites",
    "rotulo": "Convites para marcar",
    "grupo": "Atendimento"
  },
  {
    "tab": "bloqueiodebito",
    "rotulo": "Bloqueio por débito",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "antecipacao",
    "rotulo": "Antecipação de consulta",
    "grupo": "Atendimento"
  },
  {
    "tab": "cedervaga",
    "rotulo": "Ceder a vaga",
    "grupo": "Atendimento"
  },
  {
    "tab": "sobreaviso",
    "rotulo": "Sobreaviso do dia",
    "grupo": "Atendimento"
  },
  {
    "tab": "agendaprof",
    "rotulo": "Agenda do profissional",
    "grupo": "Atendimento"
  },
  {
    "tab": "trocahorario",
    "rotulo": "Troca de horário",
    "grupo": "Atendimento"
  },
  {
    "tab": "segundaopiniao",
    "rotulo": "Segunda opinião",
    "grupo": "Atendimento"
  },
  {
    "tab": "prazoclinico",
    "rotulo": "Prazo clínico",
    "grupo": "Atendimento"
  },
  {
    "tab": "posalta",
    "rotulo": "Retorno pós-alta",
    "grupo": "Atendimento"
  },
  {
    "tab": "internacao",
    "rotulo": "Agenda na internação",
    "grupo": "Atendimento"
  },
  {
    "tab": "ligacoes",
    "rotulo": "Pedidos de ligação",
    "grupo": "Atendimento"
  },
  {
    "tab": "acompanhante",
    "rotulo": "Acompanhante",
    "grupo": "Atendimento"
  },
  {
    "tab": "avisoatraso",
    "rotulo": "Aviso de atraso",
    "grupo": "Atendimento"
  },
  {
    "tab": "preparoconf",
    "rotulo": "Preparo confirmado",
    "grupo": "Atendimento"
  },
  {
    "tab": "precaucaosala",
    "rotulo": "Precaução na agenda",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "valorcritico",
    "rotulo": "Consulta por valor crítico",
    "grupo": "Atendimento"
  },
  {
    "tab": "reuniao",
    "rotulo": "Reunião multidisciplinar",
    "grupo": "Oncologia"
  },
  {
    "tab": "rhc",
    "rotulo": "Estadiamento e RHC",
    "grupo": "Oncologia"
  },
  {
    "tab": "paliativos",
    "rotulo": "Cuidados paliativos",
    "grupo": "Oncologia"
  },
  {
    "tab": "conciliacao",
    "rotulo": "Conciliação medicamentosa",
    "grupo": "Oncologia"
  },
  {
    "tab": "farmacovigilancia",
    "rotulo": "Farmacovigilância",
    "grupo": "Oncologia"
  },
  {
    "tab": "riscos",
    "rotulo": "Escalas de risco",
    "grupo": "Oncologia"
  },
  {
    "tab": "cateteres",
    "rotulo": "Cateteres",
    "grupo": "Oncologia"
  },
  {
    "tab": "pesquisa",
    "rotulo": "Pesquisa clínica",
    "grupo": "Oncologia"
  },
  {
    "tab": "oncogenetica",
    "rotulo": "Oncogenética",
    "grupo": "Oncologia"
  },
  {
    "tab": "dor",
    "rotulo": "Controle da dor",
    "grupo": "Oncologia"
  },
  {
    "tab": "distress",
    "rotulo": "Distress psicossocial",
    "grupo": "Oncologia"
  },
  {
    "tab": "navegacao",
    "rotulo": "Navegação",
    "grupo": "Oncologia"
  },
  {
    "tab": "fertilidade",
    "rotulo": "Oncofertilidade",
    "grupo": "Oncologia"
  },
  {
    "tab": "sobrevivencia",
    "rotulo": "Sobrevivência",
    "grupo": "Oncologia"
  },
  {
    "tab": "toxicidade",
    "rotulo": "Toxicidade",
    "grupo": "Oncologia"
  },
  {
    "tab": "consentimento",
    "rotulo": "Consentimento de QT",
    "grupo": "Oncologia"
  },
  {
    "tab": "rastreamento",
    "rotulo": "Rastreamento",
    "grupo": "Oncologia"
  },
  {
    "tab": "biomarcadores",
    "rotulo": "Biomarcadores",
    "grupo": "Oncologia"
  },
  {
    "tab": "recist",
    "rotulo": "Resposta RECIST",
    "grupo": "Oncologia"
  },
  {
    "tab": "manipulacao",
    "rotulo": "Manipulação de QT",
    "grupo": "Oncologia"
  },
  {
    "tab": "marcadores",
    "rotulo": "Marcadores séricos",
    "grupo": "Oncologia"
  },
  {
    "tab": "linfedema",
    "rotulo": "Linfedema",
    "grupo": "Oncologia"
  },
  {
    "tab": "cardio",
    "rotulo": "Cardio-oncologia",
    "grupo": "Oncologia"
  },
  {
    "tab": "khorana",
    "rotulo": "Risco de trombose",
    "grupo": "Oncologia"
  },
  {
    "tab": "gcsf",
    "rotulo": "G-CSF",
    "grupo": "Oncologia"
  },
  {
    "tab": "g8",
    "rotulo": "Triagem G8",
    "grupo": "Oncologia"
  },
  {
    "tab": "hepatiteb",
    "rotulo": "Hepatite B",
    "grupo": "Oncologia"
  },
  {
    "tab": "lise",
    "rotulo": "Lise tumoral",
    "grupo": "Oncologia"
  },
  {
    "tab": "antiemese",
    "rotulo": "Antiemético",
    "grupo": "Oncologia"
  },
  {
    "tab": "ossea",
    "rotulo": "Proteção óssea",
    "grupo": "Oncologia"
  },
  {
    "tab": "irae",
    "rotulo": "Imunoterapia (irAE)",
    "grupo": "Oncologia"
  },
  {
    "tab": "qtc",
    "rotulo": "QTc",
    "grupo": "Oncologia"
  },
  {
    "tab": "profilaxia",
    "rotulo": "Profilaxia infecciosa",
    "grupo": "Oncologia"
  },
  {
    "tab": "dessens",
    "rotulo": "Dessensibilização",
    "grupo": "Oncologia"
  },
  {
    "tab": "preconsulta",
    "rotulo": "Pré-consulta",
    "grupo": "Atendimento"
  },
  {
    "tab": "bloqueios",
    "rotulo": "Bloqueios",
    "grupo": "Regras da agenda"
  },
  {
    "tab": "pa",
    "rotulo": "Pronto-atendimento",
    "grupo": "Assistencial"
  },
  {
    "tab": "visitas",
    "rotulo": "Visitas",
    "grupo": "Atendimento"
  },
  {
    "tab": "sac",
    "rotulo": "SAC / Ouvidoria",
    "grupo": "Atendimento"
  },
  {
    "tab": "same",
    "rotulo": "Arquivo (SAME)",
    "grupo": "Apoio"
  },
  {
    "tab": "lgpd",
    "rotulo": "LGPD",
    "grupo": "Apoio",
    "papeis": [
      "recepcao",
      "faturamento",
      "admin"
    ]
  },
  {
    "tab": "rouparia",
    "rotulo": "Rouparia",
    "grupo": "Hotelaria"
  },
  {
    "tab": "planejamento",
    "rotulo": "Planos de ação",
    "grupo": "Gerencial"
  },
  {
    "tab": "bsc",
    "rotulo": "BSC",
    "grupo": "Gerencial"
  },
  {
    "tab": "licitacoes",
    "rotulo": "Licitações e contratos",
    "grupo": "Suprimentos"
  },
  {
    "tab": "investimentos",
    "rotulo": "Investimentos",
    "grupo": "Controladoria"
  },
  {
    "tab": "checkup",
    "rotulo": "Check-up",
    "grupo": "Assistencial"
  },
  {
    "tab": "homecare",
    "rotulo": "Home Care",
    "grupo": "Assistencial"
  },
  {
    "tab": "hemodialise",
    "rotulo": "Hemodiálise",
    "grupo": "SADT"
  },
  {
    "tab": "transplantes",
    "rotulo": "Transplantes",
    "grupo": "SADT"
  },
  {
    "tab": "conforto",
    "rotulo": "Conforto e Dietas",
    "grupo": "Hotelaria"
  },
  {
    "tab": "quimio",
    "rotulo": "Prescrição de QT",
    "grupo": "Assistencial"
  },
  {
    "tab": "enfermagem",
    "rotulo": "Enfermagem",
    "grupo": "Assistencial"
  },
  {
    "tab": "laboratorio",
    "rotulo": "Laboratório",
    "grupo": "SADT"
  },
  {
    "tab": "ccih",
    "rotulo": "CCIH",
    "grupo": "Apoio"
  },
  {
    "tab": "imunizacao",
    "rotulo": "Imunização",
    "grupo": "SADT"
  },
  {
    "tab": "nutricao",
    "rotulo": "Nutrição",
    "grupo": "Hotelaria"
  },
  {
    "tab": "prontuario",
    "rotulo": "Prontuário",
    "grupo": "Assistencial"
  },
  {
    "tab": "sos",
    "rotulo": "SOS",
    "grupo": "Apoio"
  },
  {
    "tab": "laudos",
    "rotulo": "Laudos",
    "grupo": "SADT"
  },
  {
    "tab": "patologia",
    "rotulo": "Anatomia patológica",
    "grupo": "SADT"
  },
  {
    "tab": "sangue",
    "rotulo": "Agência transfusional",
    "grupo": "SADT"
  },
  {
    "tab": "manutencao",
    "rotulo": "Manutenção",
    "grupo": "Apoio"
  },
  {
    "tab": "cirurgico",
    "rotulo": "Centro cirúrgico",
    "grupo": "Assistencial"
  },
  {
    "tab": "radioterapia",
    "rotulo": "Radioterapia",
    "grupo": "SADT"
  },
  {
    "tab": "leitos",
    "rotulo": "Leitos",
    "grupo": "Assistencial"
  },
  {
    "tab": "teleconsulta",
    "rotulo": "Teleconsulta",
    "grupo": "Atendimento"
  },
  {
    "tab": "portal",
    "rotulo": "Portal do paciente",
    "grupo": "Atendimento"
  },
  {
    "tab": "assinaturas",
    "rotulo": "Assinaturas",
    "grupo": "Apoio"
  },
  {
    "tab": "escala",
    "rotulo": "Escala de plantão",
    "grupo": "Assistencial"
  },
  {
    "tab": "higienizacao",
    "rotulo": "Higienização",
    "grupo": "Hotelaria"
  },
  {
    "tab": "cme",
    "rotulo": "CME",
    "grupo": "Apoio"
  },
  {
    "tab": "seguranca",
    "rotulo": "Segurança do paciente",
    "grupo": "Apoio"
  },
  {
    "tab": "indicadores",
    "rotulo": "Indicadores",
    "grupo": "Gerencial"
  },
  {
    "tab": "relatorios",
    "rotulo": "Relatórios",
    "grupo": "Gerencial"
  },
  {
    "tab": "auditoria",
    "rotulo": "Auditoria",
    "grupo": "Administração"
  },
  {
    "tab": "usuarios",
    "rotulo": "Usuários",
    "grupo": "Administração",
    "papeis": [
      "admin"
    ]
  },
  {
    "tab": "webhooks",
    "rotulo": "Webhooks",
    "grupo": "Administração",
    "papeis": [
      "admin"
    ]
  }
];
