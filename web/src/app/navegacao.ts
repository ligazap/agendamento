import { CalendarPlus, ClipboardList, Hourglass, House, Megaphone, Palette, Users, type LucideIcon } from 'lucide-react';
import type { Papel } from './papeis';

export interface ItemMenu {
  id: string;
  rotulo: string;
  caminho: string;
  icone: LucideIcon;
  /** Quem vê (sem lista = todos). Segue as permissões da API para as rotas que a tela usa. */
  papeis?: Papel[];
  palavras?: string;
}
export interface GrupoMenu { id: string; rotulo: string; itens: ItemMenu[] }

/** Telas já migradas para o app novo, agrupadas por área (as demais abrem no front atual). */
export const MENU: GrupoMenu[] = [
  { id: 'principal', rotulo: '', itens: [{ id: 'inicio', rotulo: 'Início', caminho: '/', icone: House, palavras: 'painel dashboard hoje' }] },
  {
    id: 'agenda', rotulo: 'Agenda', itens: [
      { id: 'agenda', rotulo: 'Agenda do dia', caminho: '/agenda', icone: ClipboardList, palavras: 'agenda dia confirmar check-in chegada falta cancelar senha' },
      { id: 'pacientes', rotulo: 'Pacientes', caminho: '/pacientes', icone: Users, palavras: 'paciente cadastro cpf prontuário convênio carteirinha cns histórico' },
      { id: 'fila', rotulo: 'Fila e chamada', caminho: '/fila', icone: Megaphone, palavras: 'fila senha chegada chamar chamada painel tv prioridade sala' },
      { id: 'espera', rotulo: 'Fila de espera', caminho: '/espera', icone: Hourglass, palavras: 'fila espera vaga lista aguardando prazo clínico prioridade' },
      { id: 'agendamento', rotulo: 'Agendamento', caminho: '/agendamento', icone: CalendarPlus, palavras: 'agendar vaga horário calendário consulta exame medicação paciente', papeis: ['recepcao'] },
    ],
  },
  {
    id: 'sistema', rotulo: 'Sistema', itens: [
      { id: 'design', rotulo: 'Sistema de design', caminho: '/design', icone: Palette, palavras: 'cores componentes tema', papeis: ['admin'] },
    ],
  },
];
