/**
 * Tempos de cache do agendamento (Opção 2, PR de lentidão). As chaves das consultas são estáveis (objetos de filtro,
 * hash pelo TanStack Query): voltar a um mês ou dia já visto dentro do prazo não refaz a busca, e uma chave que muda
 * cancela a requisição anterior pelo `signal`. Agendar, cancelar e as ações da agenda invalidam 'disponibilidade' e
 * 'agenda-dia', então o cache não esconde uma vaga que acabou de ser ocupada; o servidor também recusa horário ocupado.
 */
export const TTL = {
  /** Busca do mês, dias com vaga, horários do dia e grade do prestador. */
  agenda: 60_000,
  catalogo: 5 * 60_000,
  paciente: 5 * 60_000,
} as const;
