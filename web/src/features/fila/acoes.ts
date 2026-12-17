import type { MotivoPrioridade, Senha } from '@/api/fila';
import { pode, type Papel } from '@/app/papeis';

export type AcaoSenha = 'chamar' | 'rechamar' | 'iniciar' | 'ausente' | 'voltar' | 'prioridade' | 'cancelar';

export const ROTULO_ACAO_SENHA: Record<AcaoSenha, string> = {
  chamar: 'Chamar', rechamar: 'Rechamar', iniciar: 'Iniciar atendimento', ausente: 'Não apareceu', voltar: 'Voltar à fila',
  prioridade: 'Prioridade', cancelar: 'Cancelar',
};

/** Quem chama, inicia e marca ausência: recepção e farmácia (FRENTE na API). Chegada, prioridade e cancelamento: recepção. */
export const podeChamar = (papel: Papel | undefined) => pode(papel, ['recepcao', 'farmacia']);
export const podeRecepcao = (papel: Papel | undefined) => pode(papel, ['recepcao']);

/** Ações de cada senha por perfil e situação: as mesmas do painel de chamada do front atual. */
export function acoesDaSenha(s: Pick<Senha, 'situacao' | 'motivo_prioridade'>, papel: Papel | undefined): AcaoSenha[] {
  const out: AcaoSenha[] = [];
  const espera = s.situacao === 'aguardando' || s.situacao === 'ausente';
  if (podeChamar(papel)) {
    if (espera) out.push('chamar');
    if (s.situacao === 'chamado') out.push('rechamar', 'iniciar', 'ausente');
    if (s.situacao === 'ausente') out.push('voltar');
  }
  if (podeRecepcao(papel)) {
    if (espera && s.motivo_prioridade !== 'idoso_80') out.push('prioridade');
    if (espera || s.situacao === 'chamado') out.push('cancelar');
  }
  return out;
}

/** Motivo da prioridade em poucas palavras (coluna Senha). */
export const MOTIVO_CURTO: Record<MotivoPrioridade, string> = {
  idoso_80: '80+', idoso_60: '60+', gestante: 'gestante', lactante: 'lactante', crianca_colo: 'criança de colo', deficiencia: 'PcD', obesidade: 'obesidade',
};

/** Motivos que a recepção marca (Lei 10.048/2000); a idade vem do cadastro. */
export const MOTIVOS_RECEPCAO: [string, string][] = [
  ['gestante', 'Gestante'], ['lactante', 'Lactante'], ['crianca_colo', 'Pessoa com criança de colo'],
  ['deficiencia', 'Pessoa com deficiência (inclui TEA)'], ['obesidade', 'Pessoa obesa'],
];
