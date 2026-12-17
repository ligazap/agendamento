import {
  ArrowUp, Ban, BellRing, CircleCheck, CircleCheckBig, CircleDashed, CircleX, Clock, Hourglass, Megaphone, Minus, RotateCw, Siren, Stethoscope, UserCheck, UserX,
  type LucideIcon,
} from 'lucide-react';

/** Famílias de cor de status: fixas no sistema todo (tokens --st-*). */
export type Tom = 'confirmado' | 'aguardando' | 'urgente' | 'atendimento' | 'cancelado' | 'falta' | 'livre' | 'neutro';

export interface StatusDef { rotulo: string; tom: Tom; icone: LucideIcon }

/**
 * Situações de agendamento e de horário. A cor vem sempre com ícone e texto (nunca só cor), para daltônicos e impressão.
 * As chaves são as da API: status do agendamento (appointment_status) e situação do horário (GET /schedule-day).
 */
export const STATUS: Record<string, StatusDef> = {
  confirmado: { rotulo: 'Confirmado', tom: 'confirmado', icone: CircleCheck },
  agendado: { rotulo: 'Agendado', tom: 'aguardando', icone: Clock },
  aguardando: { rotulo: 'Aguardando', tom: 'aguardando', icone: Clock },
  presente: { rotulo: 'Presente', tom: 'aguardando', icone: UserCheck },
  reservado: { rotulo: 'Reservado', tom: 'aguardando', icone: Hourglass },
  urgente: { rotulo: 'Urgente', tom: 'urgente', icone: Siren },
  em_atendimento: { rotulo: 'Em atendimento', tom: 'atendimento', icone: Stethoscope },
  realizado: { rotulo: 'Atendido', tom: 'neutro', icone: CircleCheckBig },
  atendido: { rotulo: 'Atendido', tom: 'neutro', icone: CircleCheckBig },
  cancelado: { rotulo: 'Cancelado', tom: 'cancelado', icone: CircleX },
  reagendado: { rotulo: 'Reagendado', tom: 'cancelado', icone: RotateCw },
  bloqueado: { rotulo: 'Bloqueado', tom: 'cancelado', icone: Ban },
  faltou: { rotulo: 'Faltou', tom: 'falta', icone: UserX },
  falta: { rotulo: 'Falta', tom: 'falta', icone: UserX },
  livre: { rotulo: 'Livre', tom: 'livre', icone: CircleDashed },
  // Financeiro do atendimento (financial_status)
  pendente_autorizacao: { rotulo: 'Aguardando autorização', tom: 'aguardando', icone: Hourglass },
  autorizado: { rotulo: 'Autorizado', tom: 'confirmado', icone: CircleCheck },
  negado: { rotulo: 'Negado', tom: 'cancelado', icone: CircleX },
  isento_coberto: { rotulo: 'Coberto', tom: 'confirmado', icone: CircleCheck },
  particular_pendente: { rotulo: 'Particular a pagar', tom: 'aguardando', icone: Clock },
  particular_pago: { rotulo: 'Particular pago', tom: 'confirmado', icone: CircleCheck },
  faturado: { rotulo: 'Faturado', tom: 'neutro', icone: CircleCheckBig },
  // Validação da farmácia (pharma_status) e reservas de estoque (reservation_status)
  pendente: { rotulo: 'Pendente', tom: 'aguardando', icone: Hourglass },
  validado: { rotulo: 'Validado', tom: 'confirmado', icone: CircleCheck },
  reprovado: { rotulo: 'Reprovado', tom: 'cancelado', icone: CircleX },
  reservada: { rotulo: 'Reservada', tom: 'aguardando', icone: Hourglass },
  consumida: { rotulo: 'Consumida', tom: 'neutro', icone: CircleCheckBig },
  estornada: { rotulo: 'Estornada', tom: 'cancelado', icone: RotateCw },
  // Senhas da fila de chegada (queue_tickets) e painéis de TV
  chamado: { rotulo: 'Chamado', tom: 'urgente', icone: Megaphone },
  ausente: { rotulo: 'Ausente', tom: 'falta', icone: UserX },
  concluido: { rotulo: 'Concluído', tom: 'neutro', icone: CircleCheckBig },
  ativo: { rotulo: 'Ativo', tom: 'confirmado', icone: CircleCheck },
  revogado: { rotulo: 'Revogado', tom: 'cancelado', icone: Ban },
  // Fila de espera (waitlist): situação e prioridade
  notificado: { rotulo: 'Avisado da vaga', tom: 'atendimento', icone: BellRing },
  alta: { rotulo: 'Alta', tom: 'falta', icone: ArrowUp },
  normal: { rotulo: 'Normal', tom: 'neutro', icone: Minus },
};

export function statusDe(chave: string): StatusDef {
  return STATUS[chave] ?? { rotulo: chave.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()), tom: 'neutro', icone: CircleDashed };
}

/** Classes de cor de cada tom (texto, fundo e borda). */
export const TOM_CLASSES: Record<Tom, string> = {
  confirmado: 'text-[var(--st-confirmado)] bg-[var(--st-confirmado-bg)] border-[color-mix(in_oklch,var(--st-confirmado)_28%,transparent)]',
  aguardando: 'text-[var(--st-aguardando)] bg-[var(--st-aguardando-bg)] border-[color-mix(in_oklch,var(--st-aguardando)_30%,transparent)]',
  urgente: 'text-[var(--st-urgente)] bg-[var(--st-urgente-bg)] border-[color-mix(in_oklch,var(--st-urgente)_30%,transparent)]',
  atendimento: 'text-[var(--st-atendimento)] bg-[var(--st-atendimento-bg)] border-[color-mix(in_oklch,var(--st-atendimento)_28%,transparent)]',
  cancelado: 'text-[var(--st-cancelado)] bg-[var(--st-cancelado-bg)] border-[color-mix(in_oklch,var(--st-cancelado)_25%,transparent)]',
  falta: 'text-[var(--st-falta)] bg-[var(--st-falta-bg)] border-[color-mix(in_oklch,var(--st-falta)_28%,transparent)]',
  livre: 'text-[var(--st-livre)] bg-[var(--st-livre-bg)] border-[color-mix(in_oklch,var(--st-livre)_28%,transparent)]',
  neutro: 'text-ink-2 bg-surface-2 border-line',
};

/** Cor sólida do tom (barra lateral, ponto da legenda, gráfico). */
export const TOM_COR: Record<Tom, string> = {
  confirmado: 'var(--st-confirmado)', aguardando: 'var(--st-aguardando)', urgente: 'var(--st-urgente)',
  atendimento: 'var(--st-atendimento)', cancelado: 'var(--st-cancelado)', falta: 'var(--st-falta)', livre: 'var(--st-livre)',
  neutro: 'var(--ink-3)',
};
