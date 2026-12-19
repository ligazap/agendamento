import { api, qs } from './cliente';
import type { TipoAtendimento } from './agendamento';

/** Linha da agenda do dia (GET /appointments?data=). Mesmos campos que o front atual usa. */
export interface ItemAgenda {
  id: string;
  protocolo: string;
  status: string;
  tipo: TipoAtendimento;
  subtipo: string;
  start_at: string;
  end_at: string;
  origem?: string | null;
  validacao_farmaceutica: string;
  encaixe_motivo?: string | null;
  alertas_estoque?: string[] | null;
  paciente: string;
  prontuario?: string | null;
  procedimento: string;
  protocolo_terapeutico?: string | null;
  profissional?: string | null;
  sala: string;
  poltrona?: string | null;
  equipamento?: string | null;
  status_financeiro?: string | null;
  convenio: string;
  fracao?: number | null;
  fracoes?: number | null;
}

/** Detalhe de um agendamento (GET /appointments/:id). */
export interface DetalheAgendamento {
  id: string;
  protocolo: string;
  status: string;
  tipo: string;
  paciente: { nome: string; cpf?: string | null; prontuario?: string | null };
  procedimento: { nome: string };
  protocolo_terapeutico?: { codigo: string; nome: string; ciclo?: number | null } | null;
  especialidade?: string | null;
  inicio: string;
  inicio_local: string;
  dia_semana: string;
  profissional?: { nome: string } | null;
  local: { sala: string; andar?: string | null; poltrona?: string | null; equipamento?: string | null };
  financeiro?: { status: string; convenio: string; plano?: string | null; guia?: string | null; valor_previsto?: number | string | null; avisos?: string[] | null } | null;
  acessibilidade?: { necessidades: { nome: string }[]; observacoes?: string | null } | null;
  estoque: { reservas: { item: string; quantidade: number | string; status: string }[] };
  mensagem_whatsapp?: string | null;
}

export interface MotivoCancelamento { id: string; nome: string; categoria_nome: string; ativo: boolean }

export const buscarAgenda = (p: { data: string; tipo?: string; status?: string }) =>
  api<{ data: string; agendamentos: ItemAgenda[] }>('GET', `/appointments${qs(p)}`);
export const buscarDetalhe = (id: string) => api<DetalheAgendamento>('GET', `/appointments/${encodeURIComponent(id)}`);
export const buscarMotivosCancelamento = () => api<{ motivos: MotivoCancelamento[] }>('GET', '/cancellation-reasons');

const caminho = (id: string, acao: string) => `/appointments/${encodeURIComponent(id)}/${acao}`;
export const confirmar = (id: string) => api('PATCH', caminho(id, 'confirm'), {});
export const mudarStatus = (id: string, status: 'em_atendimento' | 'realizado' | 'faltou', motivo?: string) =>
  api<{ taxa?: { mensagem: string } | null }>('PATCH', caminho(id, 'status'), { status, motivo });
export const cancelar = (id: string, corpo: { motivo_id?: string; motivo?: string }) =>
  api<{ estoque_estornado_itens: number; fila_espera_notificados: number; taxa?: { mensagem: string } | null }>(
    'PATCH', caminho(id, 'cancel'), corpo, { 'idempotency-key': crypto.randomUUID() });
export const validarPrescricao = (id: string, corpo: { status: 'validado' | 'reprovado'; motivo?: string }) =>
  api('PATCH', caminho(id, 'pharma-validation'), corpo);
export const autorizarGuia = (id: string, corpo: { status: 'autorizado' | 'negado'; numero_guia?: string; senha?: string; motivo?: string }) =>
  api('PATCH', caminho(id, 'authorization'), corpo);
export const registrarChegada = (corpo: { protocolo: string; prioridade?: string }) =>
  api<{ senha: string; sala: { nome: string } }>('POST', '/queue/tickets', corpo);
