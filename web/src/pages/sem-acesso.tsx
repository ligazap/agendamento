import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { useMe } from '@/app/sessao';
import { pode, type Papel } from '@/app/papeis';
import { Vazio } from '@/components/ui/pagina';

/** Mesma regra do front atual: a tela só abre para os papéis que a API aceita nas rotas que ela usa. */
export function ComPermissao({ papeis, children }: { papeis?: Papel[]; children: ReactNode }) {
  const me = useMe();
  if (papeis && !pode(me.papel, papeis)) return <SemAcesso />;
  return <>{children}</>;
}

export function SemAcesso() {
  return (
    <Vazio icone={<Lock />} titulo="Seu perfil não tem acesso a esta tela"
      texto="Fale com o administrador do hospital se precisar dela." />
  );
}
