import { api, qs } from './cliente';

export type TipoAtendimento = 'consulta' | 'exame' | 'cirurgia' | 'medicacao';

export interface Catalogo {
  especialidades?: { id: string; codigo: string; nome: string }[];
  procedimentos: { id: string; codigo: string; nome: string; tipo: TipoAtendimento; especialidade?: string | null; duracao_minutos?: number }[];
  protocolos_terapeuticos: { codigo: string; nome: string; procedimento: string; duracao_minutos: number }[];
  profissionais: { id: string; nome: string; categoria?: string; especialidade?: string | null }[];
  convenios: { id: string; nome: string; tipo?: string; planos?: { id: string; nome: string }[] }[];
  salas?: { id: string; nome: string; tipo?: string }[];
}

export interface Slot {
  inicio: string;
  inicio_local: string;
  slot_token: string;
  profissional: { id: string; nome: string } | null;
  local: { sala: string; poltrona?: string | null; equipamento?: string | null };
  preferido?: boolean;
  vaga_protegida?: { motivo: string } | null;
  limite_diario?: { usados: number; maximo: number; turno_nome: string } | null;
  leito_pos_operatorio_reservavel?: boolean;
}

export interface Cobertura {
  tipo_pagamento: string;
  coberto: boolean;
  convenio?: { id?: string; nome: string } | null;
  plano?: { id?: string; nome: string } | null;
  avisos: string[];
  status_financeiro_inicial: string;
  valor_previsto: number | string;
  exige_autorizacao?: boolean;
}

export interface Resultado {
  procedimento: { id: string; nome: string; tipo: TipoAtendimento };
  protocolo?: { codigo: string; nome?: string } | null;
  cobertura: Cobertura;
  slots: Slot[];
  bloqueios: { codigo: string; mensagem: string }[];
  estoque: { status: string; alertas: string[] };
  validacao_farmaceutica?: string | null;
  preparo?: { titulo: string; texto_whatsapp: string } | null;
  sugestao?: string | null;
  politica_faltas?: { bloqueado: boolean; faltas: number; dias: number } | null;
  intervalos?: { modo: string; motivo: string; evitar_de: string; evitar_ate: string; outro: { procedimento: string; protocolo: string; inicio: string } }[];
  pre_requisitos?: { atendido: boolean; regra: { modo: string; dias: number }; exige: { nome: string }; por?: { protocolo: string; status: string } | null }[];
  janela?: { antecedencia_min_horas?: number | null; ate?: string | null } | null;
  acessibilidade?: { necessidades: { nome: string }[]; observacoes?: string | null } | null;
  avisos_agenda?: { texto: string; publico: boolean }[];
  retorno?: { sem_cobranca_ate: string; consulta_de_origem: string; prazo_dias: number; profissional_id?: string | null } | null;
  preferencias?: { dias_semana: number[]; turno: string; profissional_id?: string | null } | null;
  duracao_minutos: number;
}

export interface FiltrosBusca {
  tipo: TipoAtendimento;
  especialidade?: string;
  procedimento_id?: string;
  protocolo?: string;
  profissional_id?: string;
  periodo?: 'qualquer' | 'manha' | 'tarde';
  convenio_id?: string;
  plano_id?: string;
}

export type ParamsDisponibilidade = FiltrosBusca & {
  paciente_id?: string; data_inicio: string; data_fim: string; limite?: number; max_por_dia?: number;
};

export interface Paciente {
  id: string; nome: string; cpf?: string | null; telefone?: string | null; data_nascimento?: string | null; cns?: string | null;
  prontuario: string; convenio?: string | null; plano?: string | null; carteirinha_validade?: string | null;
}

export type Situacao = 'livre' | 'agendado' | 'confirmado' | 'presente' | 'em_atendimento' | 'atendido' | 'faltou' | 'reservado' | 'bloqueado';

export interface Prestador {
  profissional: { id: string; nome: string; conselho?: string | null } | null;
  especialidade?: { nome: string } | null;
  locais: { sala: string; andar?: string | null }[];
  totais: { vagas: number; livres: number; ocupadas: number; bloqueadas: number; reservadas?: number };
  proximos: { inicio: string; hora: string }[];
  linhas?: {
    hora: string; inicio: string; fim?: string; sala?: string | null; situacao: Situacao; passado?: boolean; continuacao?: boolean;
    fora_da_grade?: boolean; motivo?: string | null;
    agendamento?: {
      id?: string; status?: string; status_financeiro?: string | null;
      paciente: { id?: string; nome: string; idade?: number | null; sexo?: string | null; prontuario?: string | null };
      protocolo: string; servico: string; plano: string; encaixe?: boolean;
    } | null;
  }[];
}

export interface Historico {
  paciente: {
    id?: string; nome: string; prontuario: string; cpf?: string | null; cns?: string | null; sexo?: string | null; idade?: number | null; convenio?: string | null; plano?: string | null;
    /** Ainda não vêm da API: dependem de campo novo no cadastro do paciente. */
    nome_social?: string | null; acomodacao?: string | null;
  };
  agendamentos: {
    id?: string; inicio: string; fim?: string; tipo: TipoAtendimento; encaixe?: boolean; status: string; motivo_cancelamento?: string | null; sala?: string | null; andar?: string | null;
    /** Unidade do atendimento (ex.: prédio ou anexo). Ainda não vem da API: depende de campo novo nas salas. */
    unidade?: string | null; status_financeiro?: string | null;
    especialidade?: string | null; prestador?: { nome: string; conselho?: string | null } | null; servico: string; plano: string; protocolo: string;
    atualizado_por?: string | null; atualizado_em: string;
  }[];
  total: number;
}

export interface Agendado {
  id: string; protocolo: string; status: string; inicio: string; inicio_local: string; dia_semana?: string;
  procedimento: { nome: string }; paciente: { nome: string; prontuario?: string };
  local: { sala: string; poltrona?: string | null }; profissional?: { nome: string } | null;
  financeiro?: { convenio?: string; plano?: string | null; status?: string; valor_previsto?: number | string; avisos?: string[] };
  mensagem_whatsapp?: string;
}

export interface PedidoAgendamento {
  slot_token: string; paciente: { id: string }; aceita_particular: boolean; convenio_id?: string; plano_id?: string;
  subtipo?: string; ciclo?: number; observacoes?: string; guia?: { numero: string; senha?: string };
  prerequisito_dispensa?: string; intervalo_dispensa?: string; limite_dispensa?: string;
  duplicidade_dispensa?: string; restricao_dispensa?: string;
}

export const buscarCatalogo = () => api<Catalogo>('GET', '/catalog');
export const buscarDisponibilidade = (p: ParamsDisponibilidade, signal?: AbortSignal) =>
  api<{ resultados: Resultado[] }>('GET', `/availability${qs({ ...p })}`, undefined, {}, { signal });
export const buscarFeriados = (ano: number) =>
  api<{ feriados: { data: string; nome: string; dia_semana: string; tipo: string; ja_bloqueado: boolean }[] }>('GET', `/holidays${qs({ ano })}`);
export const buscarAgendaDoDia = (p: { dia: string; tipo: TipoAtendimento; profissional_id?: string; especialidade?: string }, signal?: AbortSignal) =>
  api<{ dia: string; prestadores: Prestador[] }>('GET', `/schedule-day${qs(p)}`, undefined, {}, { signal });
export const buscarPacientes = (busca: string, signal?: AbortSignal) =>
  api<{ pacientes: Paciente[] }>('GET', `/patients${qs({ busca })}`, undefined, {}, { signal });
export const buscarHistorico = (id: string) => api<Historico>('GET', `/patients/${encodeURIComponent(id)}/appointments${qs({ limite: 500 })}`);
export const agendar = (corpo: PedidoAgendamento) =>
  api<Agendado>('POST', '/appointments', corpo, { 'idempotency-key': crypto.randomUUID() });

/** Duplicidade (ADR-180) e restrição de idade e sexo (ADR-181): a equipe pode marcar com justificativa. */
export const DISPENSA_POR_ERRO: Record<string, 'duplicidade_dispensa' | 'restricao_dispensa'> = {
  AGENDAMENTO_DUPLICADO: 'duplicidade_dispensa', RESTRICAO_PACIENTE: 'restricao_dispensa',
};
