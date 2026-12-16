import { CalendarClock } from 'lucide-react';
import { CabecalhoPagina, Vazio } from '@/components/ui/pagina';
import { useMe } from '@/app/sessao';

/** Início (o painel com os números do dia entra com o módulo de agendamento). */
export function PaginaInicio() {
  const { nome, tipo_acesso } = useMe();
  const hora = new Date().getHours();
  const saudacao = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  return (
    <>
      <CabecalhoPagina titulo={tipo_acesso === 'usuario' ? `${saudacao}, ${nome.split(' ')[0]}` : saudacao} descricao="Este é o app novo do LigaSystem. As telas chegam aqui aos poucos; as demais continuam no sistema atual." />
      <Vazio icone={<CalendarClock />} titulo="Seu painel do dia vem aqui" texto="Com o agendamento migrado, o início mostra as agendas, as vagas e as faltas de hoje." />
    </>
  );
}
