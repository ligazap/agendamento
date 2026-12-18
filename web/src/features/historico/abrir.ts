/** Endereço do histórico de agendamentos de um paciente no app novo (o roteador usa a base /app). */
export const enderecoDoHistorico = (pacienteId: string) =>
  `/app/pacientes/${encodeURIComponent(pacienteId)}/historico-agendamentos`;

/**
 * Abre o histórico do paciente numa nova guia do navegador. Usa window.open sem "noopener" porque a sessão fica no
 * sessionStorage, que o navegador só copia para a guia nova quando ela nasce com opener; logo depois o opener é
 * apagado, para a guia nova não conseguir mexer nesta. Devolve false quando o navegador bloqueia a guia.
 */
export function abrirHistoricoEmNovaGuia(pacienteId: string): boolean {
  const guia = window.open(enderecoDoHistorico(pacienteId), '_blank');
  if (!guia) return false;
  try { guia.opener = null; } catch { /* a guia já é de outra origem: nada a fazer */ }
  return true;
}
