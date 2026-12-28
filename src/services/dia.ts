/**
 * O dia do hospital (ADR-673). O servidor e o banco rodam em UTC: das 21h à meia-noite de São Paulo já é "amanhã" para eles.
 * Data de "hoje" nunca sai de toISOString() nem de current_date: use hojeEm() no código e HOJE_SQL nas consultas.
 */
export const hojeEm = (timezone: string, agora = new Date()) => agora.toLocaleDateString('sv-SE', { timeZone: timezone });

/** Fuso do hospital da transação (a RLS fixa o tenant). */
export const FUSO_SQL = `(SELECT timezone FROM tenants WHERE id = current_tenant())`;
/** O current_date do hospital, para usar dentro de withTenantTx. */
export const HOJE_SQL = `(now() AT TIME ZONE ${FUSO_SQL})::date`;

/** Idade em anos completos no dia de hoje do hospital; `nascimento` começa por AAAA-MM-DD. */
export function idadeHoje(nascimento: string, timezone: string, agora = new Date()): number {
  const [na, nm, nd] = String(nascimento).slice(0, 10).split('-').map(Number);
  const [ha, hm, hd] = hojeEm(timezone, agora).split('-').map(Number);
  return ha - na - (hm < nm || (hm === nm && hd < nd) ? 1 : 0);
}
