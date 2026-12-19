import { api, qs } from './cliente';

/** Fila de chegada e chamada (ADR-099): rotas /queue da API (src/services/chamada.ts). */
export type SituacaoSenha = 'aguardando' | 'chamado' | 'em_atendimento' | 'concluido' | 'ausente' | 'cancelado';
export type MotivoPrioridade = 'idoso_80' | 'idoso_60' | 'gestante' | 'lactante' | 'crianca_colo' | 'deficiencia' | 'obesidade';

export interface Senha {
  id: string;
  senha: string;
  dia: string;
  situacao: SituacaoSenha;
  prioridade: number;
  motivo_prioridade: MotivoPrioridade | null;
  paciente: { nome: string; prontuario: string };
  agendamento: { id: string; protocolo: string; inicio: string; situacao: string; procedimento: string };
  sala: { id: string; nome: string };
  chamada: { em: string; primeira_em: string; sala: string; vezes: number; por: string } | null;
  chegada_em: string;
  chegada_por: 'recepcao' | 'portal';
  inicio_atendimento_em: string | null;
  espera_min: number | null;
  cancelamento: { em: string; por: string; motivo: string } | null;
}

export interface Fila {
  dia: string;
  senhas: Senha[];
  resumo: {
    aguardando: number; chamados: number; em_atendimento: number; ausentes: number;
    espera_media_min: number | null; espera_mediana_min: number | null; espera_maxima_min: number | null;
  };
}

export interface Painel {
  id: string; nome: string; salas: string[]; mostrar_nome: boolean; chegada_pelo_portal: boolean;
  criado_por: string; criado_em: string; revogado: { em: string; por: string } | null;
}

export const buscarFila = (sala_id?: string) => api<Fila>('GET', `/queue${qs({ sala_id })}`);
export const registrarChegada = (corpo: { protocolo: string; prioridade?: string }) => api<Senha>('POST', '/queue/tickets', corpo);
export const chamarProximo = (sala_id: string) => api<Senha>('POST', '/queue/next', { sala_id });

const t = (id: string, acao: string) => `/queue/tickets/${encodeURIComponent(id)}/${acao}`;
export const chamar = (id: string, sala_id?: string) => api<Senha>('POST', t(id, 'call'), sala_id ? { sala_id } : {});
export const iniciarAtendimento = (id: string) => api<Senha>('POST', t(id, 'start'), {});
export const marcarAusente = (id: string) => api<Senha>('POST', t(id, 'absent'), {});
export const voltarAFila = (id: string) => api<Senha>('POST', t(id, 'requeue'), {});
export const cancelarSenha = (id: string, motivo: string) => api<Senha>('POST', t(id, 'cancel'), { motivo });
export const definirPrioridade = (id: string, prioridade: string) => api<Senha>('POST', t(id, 'priority'), { prioridade });

export const buscarPaineis = () => api<{ paineis: Painel[] }>('GET', '/queue/panels');
export const criarPainel = (corpo: { nome: string; salas: string[]; mostrar_nome: boolean; chegada_pelo_portal: boolean }) =>
  api<Painel & { link: string }>('POST', '/queue/panels', corpo);
export const alterarChegadaPainel = (id: string, ativo: boolean) =>
  api<Painel>('POST', `/queue/panels/${encodeURIComponent(id)}/self-checkin`, { ativo });
export const revogarPainel = (id: string) => api<Painel>('POST', `/queue/panels/${encodeURIComponent(id)}/revoke`, {});
