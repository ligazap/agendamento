/** Datas no fuso do hospital (o /me traz fuso_horario). Dias sempre como 'AAAA-MM-DD'. */
export const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export const diaDe = (iso: string | Date, tz: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: tz });
export const hojeEm = (tz: string) => diaDe(new Date(), tz);
export const horaDe = (iso: string, tz: string) =>
  new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: tz });

/** 2026-12-16 → 16/12/2026 */
export const diaBR = (d: string) => (d ? d.split('-').reverse().join('/') : '');
/** 2026-12-16 → quarta-feira */
export const diaDaSemana = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' });
export const quando = (iso: string, tz: string) => `${diaBR(diaDe(iso, tz))} ${horaDe(iso, tz)}`;

export const mesDe = (d: string) => d.slice(0, 7);
export const nomeDoMes = (ym: string) => {
  const [a, m] = ym.split('-').map(Number);
  return `${MESES[m - 1]} de ${a}`;
};
export const somarMeses = (ym: string, n: number) => {
  const [a, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7);
};
export const ultimoDia = (ym: string) => {
  const [a, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
};
/** Período da busca do mês: de hoje (ou do dia 1) até o fim do mês, como no front atual. */
export function periodoDoMes(ym: string, hoje: string) {
  const inicio = `${ym}-01` < hoje ? hoje : `${ym}-01`;
  return { data_inicio: inicio, data_fim: `${ym}-${String(ultimoDia(ym)).padStart(2, '0')}` };
}

export const reais = (v: number | string | null | undefined) =>
  Number(v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const cpfFormatado = (c?: string | null) => (c ? c.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : '');
export const telefoneFormatado = (t?: string | null) => (t ? t.replace(/^\+55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '');
export const andar = (a?: string | null) => (!a ? '' : /andar/i.test(a) ? a : `${a} andar`);
export const sexo = (s?: string | null) => (s === 'F' ? 'Feminino' : s === 'M' ? 'Masculino' : '');
