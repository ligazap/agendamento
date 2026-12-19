import { api } from './cliente';

export type TipoEspera = 'consulta' | 'exame' | 'cirurgia' | 'medicacao';
export type PrioridadeEspera = 'urgente' | 'alta' | 'normal';

/** Pedido na fila de espera (GET /waitlist): só os que ainda aguardam vaga ou já foram avisados de uma. */
export interface PedidoEspera {
  id: string;
  status: 'aguardando' | 'notificado';
  prioridade: PrioridadeEspera;
  tipo: TipoEspera;
  periodo: 'manha' | 'tarde' | 'qualquer';
  origem: 'whatsapp_ia' | 'recepcao' | 'sistema';
  created_at: string;
  notified_at: string | null;
  paciente: string;
  telefone: string | null;
  procedimento: string | null;
  especialidade: string | null;
  prazo_clinico: string | null;
  motivo_prazo: string | null;
}

/** A API já devolve na ordem de atendimento: prazo clínico perto do fim, prioridade, prazo e chegada. */
export const buscarFilaEspera = () => api<{ fila: PedidoEspera[] }>('GET', '/waitlist');
