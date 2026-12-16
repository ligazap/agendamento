import { CalendarClock } from 'lucide-react';
import { CabecalhoPagina, Vazio } from '@/components/ui/pagina';

/** Início (o painel com os números do dia entra com o módulo de agendamento). */
export function PaginaInicio({ nome }: { nome: string }) {
  const hora = new Date().getHours();
  const saudacao = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  return (
    <>
      <CabecalhoPagina titulo={`${saudacao}, ${nome.split(' ')[0]}`} descricao="Este é o app novo do LigaSystem. As telas chegam aqui aos poucos; as demais continuam no sistema atual." />
      <Vazio icone={<CalendarClock />} titulo="Seu painel do dia vem aqui" texto="Com o agendamento migrado, o início mostra as agendas, as vagas e as faltas de hoje." />
    </>
  );
}
