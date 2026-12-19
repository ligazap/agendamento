import type { ItemAgenda } from '@/api/agenda';
import type { Papel } from '@/app/papeis';

export type Acao = 'confirmar' | 'chegada' | 'checkin' | 'falta' | 'cancelar' | 'realizado' | 'farmacia' | 'guia';

export const ROTULO_ACAO: Record<Acao, string> = {
  confirmar: 'Confirmar', chegada: 'Chegada (senha)', checkin: 'Check-in', falta: 'Falta', cancelar: 'Cancelar',
  realizado: 'Realizado', farmacia: 'Validar prescrição', guia: 'Autorizar guia',
};

/**
 * Ações de cada linha por perfil, iguais ao front atual (actionsFor em public/app.js) e às permissões da API:
 * confirmar, cancelar e mudar status são da recepção; a validação da prescrição é da farmácia; a guia é do
 * faturamento ou da recepção. O admin vê tudo.
 */
export function acoesPara(a: ItemAgenda, papel: Papel, ehHoje: boolean): Acao[] {
  const out: Acao[] = [];
  const ativo = a.status === 'agendado' || a.status === 'confirmado';
  const frente = papel === 'recepcao' || papel === 'admin';
  if (frente && a.status === 'agendado') out.push('confirmar');
  if (frente && ativo && ehHoje) out.push('chegada');
  if (frente && ativo) out.push('checkin', 'falta', 'cancelar');
  if (frente && a.status === 'em_atendimento') out.push('realizado');
  if ((papel === 'farmacia' || papel === 'admin') && a.validacao_farmaceutica === 'pendente') out.push('farmacia');
  if (papel !== 'farmacia' && a.status_financeiro === 'pendente_autorizacao') out.push('guia');
  return out;
}

export const ROTULO_TIPO: Record<string, string> = {
  consulta: 'Consultas', exame: 'Exames (imagem e laboratório)', cirurgia: 'Mapa cirúrgico', medicacao: 'Central de infusão',
};
export const ORDEM_TIPO = ['consulta', 'exame', 'cirurgia', 'medicacao'];

/** Agrupa por tipo na ordem fixa (consultas, exames, cirurgias, infusão); tipos desconhecidos vão no fim. */
export function agruparPorTipo(lista: ItemAgenda[]): [string, ItemAgenda[]][] {
  const g = new Map<string, ItemAgenda[]>();
  for (const a of lista) g.set(a.tipo, [...(g.get(a.tipo) ?? []), a]);
  const ordem = (t: string) => { const i = ORDEM_TIPO.indexOf(t); return i < 0 ? 99 : i; };
  return [...g.entries()].sort(([x], [y]) => ordem(x) - ordem(y));
}

/** Contagem por situação para a faixa de resumo. */
export function contarPorStatus(lista: ItemAgenda[]) {
  const c: Record<string, number> = {};
  for (const a of lista) c[a.status] = (c[a.status] ?? 0) + 1;
  return c;
}

export const PRIORIDADES: [string, string][] = [
  ['', 'Sem prioridade (a idade do cadastro já conta)'], ['gestante', 'Gestante'], ['lactante', 'Lactante'],
  ['crianca_colo', 'Pessoa com criança de colo'], ['deficiencia', 'Pessoa com deficiência (inclui TEA)'], ['obesidade', 'Pessoa obesa'],
];
