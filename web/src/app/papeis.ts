/** Papéis de quem usa a interface (os mesmos da API: src/middleware/auth.ts). */
export type Papel = 'recepcao' | 'farmacia' | 'faturamento' | 'admin';

export const PAPEIS: Papel[] = ['recepcao', 'farmacia', 'faturamento', 'admin'];

export const ROTULO_PAPEL: Record<Papel, string> = {
  recepcao: 'Recepção', farmacia: 'Farmácia', faturamento: 'Faturamento', admin: 'Administração',
};

/** Mesma regra do allow() da API: o admin passa em tudo. */
export function pode(papel: Papel | undefined, permitidos?: readonly Papel[]): boolean {
  if (!papel) return false;
  return !permitidos || papel === 'admin' || permitidos.includes(papel);
}
