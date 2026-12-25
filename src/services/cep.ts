/** Endereço pelo CEP (ADR-525): o servidor consulta o ViaCEP (gratuito, sem chave) e guarda o resultado em memória.
 *  A página não fala com sites de fora (CSP connect-src 'self'); sem resposta em 4 s, a recepção digita o endereço. */
import { AppError } from '../lib/errors.js';

const URL_BASE = process.env.CEP_URL ?? 'https://viacep.com.br/ws';
const cache = new Map<string, { logradouro: string; bairro: string; cidade: string; uf: string } | null>();

export async function buscarCep(cepBruto: string) {
  const cep = String(cepBruto).replace(/\D/g, '');
  if (!/^\d{8}$/.test(cep)) throw new AppError(400, 'CEP_INVALIDO', 'Informe o CEP com 8 dígitos');
  if (!cache.has(cep)) {
    let r: Response;
    try { r = await fetch(`${URL_BASE}/${cep}/json/`, { signal: AbortSignal.timeout(4000) }); } catch {
      throw new AppError(503, 'CEP_INDISPONIVEL', 'A consulta de CEP não respondeu: preencha o endereço');
    }
    if (!r.ok) throw new AppError(503, 'CEP_INDISPONIVEL', 'A consulta de CEP não respondeu: preencha o endereço');
    const j = await r.json().catch(() => ({})) as Record<string, string>;
    cache.set(cep, j.erro ? null : { logradouro: j.logradouro ?? '', bairro: j.bairro ?? '', cidade: j.localidade ?? '', uf: j.uf ?? '' });
    if (cache.size > 5000) cache.delete(cache.keys().next().value!);
  }
  const e = cache.get(cep);
  if (!e) throw new AppError(404, 'CEP_NAO_ENCONTRADO', 'CEP não encontrado');
  return { cep, ...e };
}
