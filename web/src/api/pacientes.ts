import { api, ErroApi, qs } from './cliente';

/** Paciente como a API devolve em GET/POST/PATCH /patients (src/services/patientAdmin.ts). */
export interface PacienteCadastro {
  id: string;
  nome: string;
  cpf: string | null;
  data_nascimento: string | null;
  telefone: string | null;
  email: string | null;
  prontuario: string;
  convenio_id: string | null;
  convenio: string | null;
  plano_id: string | null;
  plano: string | null;
  carteirinha: string | null;
  carteirinha_validade: string | null;
  cns: string | null;
  /** Nome social e acomodação (migration 200); ausentes enquanto a API em produção não tiver os campos. */
  nome_social?: string | null;
  acomodacao?: 'enfermaria' | 'apartamento' | null;
}

/** Campos do formulário. Vazio vira null na API (convênio, plano, carteirinha, e-mail, CNS). */
export interface DadosPaciente {
  nome: string; cpf: string; data_nascimento: string; telefone: string; email: string; prontuario: string;
  convenio_id: string; plano_id: string; carteirinha: string; carteirinha_validade: string; cns: string;
  nome_social: string; acomodacao: string;
}

export const procurarPacientes = (busca: string) => api<{ pacientes: PacienteCadastro[] }>('GET', `/patients${qs({ busca })}`);
export const cadastrarPaciente = (d: DadosPaciente) => api<PacienteCadastro>('POST', '/patients', d);
export const atualizarPaciente = (id: string, d: DadosPaciente) => api<PacienteCadastro>('PATCH', `/patients/${encodeURIComponent(id)}`, d);

/** Erros de conflito da API presos ao campo que o causou. */
const CAMPO_DO_CODIGO: Record<string, keyof DadosPaciente> = {
  PACIENTE_JA_EXISTE: 'cpf', PRONTUARIO_EM_USO: 'prontuario',
  PLANO_SEM_CONVENIO: 'convenio_id', CONVENIO_INVALIDO: 'convenio_id', PLANO_INVALIDO: 'plano_id',
};

/** Erros por campo: os da validação (400, detalhes com campo e mensagem) e os de conflito (409/422). */
export function errosPorCampo(e: unknown): Partial<Record<keyof DadosPaciente, string>> {
  if (!(e instanceof ErroApi)) return {};
  const out: Partial<Record<keyof DadosPaciente, string>> = {};
  if (Array.isArray(e.detalhes))
    for (const d of e.detalhes as { campo?: string; mensagem?: string }[])
      if (d?.campo && d.mensagem && !out[d.campo as keyof DadosPaciente]) out[d.campo as keyof DadosPaciente] = d.mensagem;
  const campo = e.codigo ? CAMPO_DO_CODIGO[e.codigo] : undefined;
  if (campo && !out[campo]) out[campo] = e.message;
  return out;
}
