import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '@/App';
import type { Catalogo, Resultado, Slot } from '@/api/agendamento';

// Tudo fictício: nenhum paciente, prestador ou hospital real.
const ME = {
  tenant_id: 't1', tenant: 'Hospital Exemplo', papel: 'recepcao', tipo_acesso: 'usuario', nome: 'Ana Teste',
  email: 'ana@exemplo.test', troca_senha_obrigatoria: false, fuso_horario: 'America/Fortaleza', licencas: { agendamento: true },
};
const CATALOGO: Catalogo = {
  especialidades: [{ id: 'e1', codigo: 'CARD', nome: 'Cardiologia' }, { id: 'e2', codigo: 'DERM', nome: 'Dermatologia' }],
  procedimentos: [
    { id: 'p1', codigo: 'C-CARD', nome: 'Consulta cardiologia', tipo: 'consulta', especialidade: 'CARD' },
    { id: 'p2', codigo: 'C-DERM', nome: 'Consulta dermatologia', tipo: 'consulta', especialidade: 'DERM' },
    { id: 'p3', codigo: 'QT1', nome: 'Infusão exemplo', tipo: 'medicacao', especialidade: 'CARD' },
  ],
  protocolos_terapeuticos: [{ codigo: 'PROT-A', nome: 'Protocolo A', procedimento: 'QT1', duracao_minutos: 60 }],
  profissionais: [
    { id: 'prof1', nome: 'Dra. Exemplo Um', especialidade: 'CARD' },
    { id: 'prof2', nome: 'Dr. Exemplo Dois', especialidade: 'CARD' },
    { id: 'prof3', nome: 'Dra. Exemplo Três', especialidade: 'DERM' },
  ],
  convenios: [{ id: 'cv1', nome: 'Convênio Exemplo', planos: [{ id: 'pl1', nome: 'Plano Básico' }] }],
};
const PACIENTE = { id: 'pac1', nome: 'Paciente Fictício', prontuario: 'P-0001', cpf: '00000000000', convenio: 'Convênio Exemplo', plano: 'Plano Básico' };

const slot = (prof: 'prof1' | 'prof2', inicioUtc: string): Slot => ({
  inicio: inicioUtc, inicio_local: inicioUtc, slot_token: `tok-${prof}-${inicioUtc}`,
  profissional: { id: prof, nome: prof === 'prof1' ? 'Dra. Exemplo Um' : 'Dr. Exemplo Dois' }, local: { sala: 'Sala 1' },
});
const resultado = (slots: Slot[]): Resultado => ({
  procedimento: { id: 'p1', nome: 'Consulta cardiologia', tipo: 'consulta' },
  cobertura: { tipo_pagamento: 'convenio', coberto: true, convenio: { nome: 'Convênio Exemplo' }, plano: { nome: 'Plano Básico' }, avisos: [], status_financeiro_inicial: 'autorizado', valor_previsto: 0 },
  slots, bloqueios: [], estoque: { status: 'ok', alertas: [] }, duracao_minutos: 30,
});
// 6/3/2030 10:00 e 10:30 em Fortaleza (UTC-3) para a Dra. Um; 7/3 para o Dr. Dois.
const SLOTS = [slot('prof1', '2030-03-06T13:00:00.000Z'), slot('prof1', '2030-03-06T13:30:00.000Z'), slot('prof2', '2030-03-07T14:00:00.000Z')];

type Resp = { status?: number; corpo: unknown };
let rotas: Record<string, (q: URLSearchParams, corpo: unknown) => Resp>;
const chamadas: { metodo: string; caminho: string; q: URLSearchParams; corpo?: unknown; cabecalhos: Headers }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-03-04T12:00:00.000Z'));
  sessionStorage.clear();
  sessionStorage.setItem('ligasystemKey', 'lss_ficticio');
  chamadas.length = 0;
  rotas = {
    'GET /me': () => ({ corpo: ME }),
    'GET /catalog': () => ({ corpo: CATALOGO }),
    'GET /holidays': () => ({ corpo: { feriados: [{ data: '2030-03-19', nome: 'Feriado Exemplo', dia_semana: 'ter', tipo: 'estadual', ja_bloqueado: true }] } }),
    'GET /schedule-day': () => ({ corpo: { dia: '2030-03-06', prestadores: [] } }),
    'GET /patients': () => ({ corpo: { pacientes: [PACIENTE] } }),
    'GET /availability': (q) => {
      const prof = q.get('profissional_id');
      const dia = q.get('data_inicio') === q.get('data_fim') ? q.get('data_inicio') : null;
      let s = SLOTS.filter((x) => !prof || x.profissional?.id === prof);
      if (dia) s = s.filter((x) => x.inicio.startsWith(dia));
      return { corpo: { resultados: [resultado(s)] } };
    },
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = new URL(url, 'http://local');
    const caminho = u.pathname.replace('/api/v1', '');
    const metodo = init.method ?? 'GET';
    const corpo = init.body ? JSON.parse(String(init.body)) : undefined;
    chamadas.push({ metodo, caminho, q: u.searchParams, corpo, cabecalhos: new Headers(init.headers) });
    const r = rotas[`${metodo} ${caminho}`]?.(u.searchParams, corpo) ?? { status: 404, corpo: { erro: { codigo: 'NAO_ENCONTRADO', mensagem: 'Rota fictícia ausente' } } };
    return new Response(JSON.stringify(r.corpo), { status: r.status ?? 200 });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function abrirAgendamento() {
  window.history.pushState({}, '', '/app/agendamento');
  const u = userEvent.setup();
  render(<App />);
  await screen.findByRole('heading', { name: 'Agendamento ambulatorial' }, { timeout: 8000 }); // tela carregada sob demanda
  return u;
}


// Hoje é 4/3/2030, 9:00 em Fortaleza. Uma agenda com prestador (com o detalhe das vagas) e uma só de sala.
const RESUMO = {
  dia: '2030-03-04',
  prestadores: [
    {
      profissional: { id: 'prof1', nome: 'Dra. Exemplo Um', conselho: 'CRM 0000' }, especialidade: { nome: 'Cardiologia' }, locais: [{ sala: 'Sala 1' }],
      totais: { vagas: 4, livres: 2, ocupadas: 2, bloqueadas: 0, reservadas: 0 },
      proximos: [{ inicio: '2030-03-04T13:00:00.000Z', hora: '10:00' }, { inicio: '2030-03-04T14:00:00.000Z', hora: '11:00' }],
    },
    {
      profissional: null, especialidade: { nome: 'Cardiologia' }, locais: [{ sala: 'Sala Exemplo 9' }],
      totais: { vagas: 2, livres: 2, ocupadas: 0, bloqueadas: 0, reservadas: 0 }, proximos: [],
    },
  ],
};
const linha = (hora: string, h: number, situacao: string, passado = false) => ({
  hora, inicio: `2030-03-04T${String(h).padStart(2, '0')}:00:00.000Z`, fim: `2030-03-04T${String(h + 1).padStart(2, '0')}:00:00.000Z`,
  sala: 'Sala 1', situacao, passado, agendamento: null,
});
const DETALHE = { dia: '2030-03-04', prestadores: [{
  ...RESUMO.prestadores[0],
  linhas: [linha('08:00', 11, 'atendido', true), linha('09:00', 12, 'confirmado'), linha('10:00', 13, 'livre'), linha('11:00', 14, 'livre')],
}] };

beforeEach(() => {
  rotas['GET /schedule-day'] = (q) => ({ corpo: q.get('profissional_id') === 'prof1' ? DETALHE : { ...RESUMO, dia: q.get('dia') } });
});

describe('panorama das agendas', () => {
  it('mostra o panorama de hoje antes da busca, com ocupação, situações e o mapa', async () => {
    await abrirAgendamento();
    const painel = await screen.findByRole('region', { name: 'Panorama das agendas' });
    expect(await within(painel).findByRole('figure', { name: 'ocupação: 33%' })).toBeInTheDocument();
    expect(within(painel).getByText(/agora 09:00/)).toBeInTheDocument();
    const sit = within(painel).getByRole('list', { name: 'Situação das vagas do dia' });
    await waitFor(() => expect(sit).toHaveTextContent(/Livre.*4/));
    expect(within(painel).getByText('100%')).toBeInTheDocument(); // todos os agendados já confirmaram ou chegaram

    const mapa = within(painel).getByRole('table', { name: 'Mapa das agendas em 04/03/2030' });
    expect(within(mapa).getByRole('rowheader', { name: /Dra. Exemplo Um/ })).toBeInTheDocument();
    expect(within(mapa).getByRole('rowheader', { name: /Sala Exemplo 9/ })).toBeInTheDocument();
    // Sem busca não marca: os horários livres aparecem, mas não são botões de agendar
    expect(within(mapa).queryByRole('button', { name: /^Agendar/ })).not.toBeInTheDocument();
    expect(within(painel).getByRole('button', { name: '10:00 com Dra. Exemplo Um' })).toBeDisabled();
    // Sem dado de paciente na tela
    expect(painel).not.toHaveTextContent(/Paciente/);
  });

  it('mapa do dia: legenda com contagem que destaca, livres sob demanda, zoom, card do horário e clique no ocupado', async () => {
    const ocupado = {
      ...linha('09:00', 12, 'confirmado'),
      agendamento: {
        id: 'a7', protocolo: 'AG-FICT-7', status: 'confirmado', servico: 'Consulta cardiologia', plano: 'Convênio Exemplo · Plano Básico',
        paciente: { id: 'pac7', nome: 'Paciente Exemplo Sete' },
      },
    };
    rotas['GET /schedule-day'] = (q) => ({ corpo: q.get('profissional_id') === 'prof1'
      ? { ...DETALHE, prestadores: [{ ...DETALHE.prestadores[0], linhas: [linha('08:00', 11, 'atendido', true), ocupado, linha('10:00', 13, 'livre'), linha('11:00', 14, 'livre')] }] }
      : { ...RESUMO, dia: q.get('dia') } });
    const u = await abrirAgendamento();
    const painel = await screen.findByRole('region', { name: 'Panorama das agendas' });
    const mapa = await within(painel).findByRole('table', { name: 'Mapa das agendas em 04/03/2030' });
    await within(mapa).findByRole('button', { name: 'Ver agendamento de 09:00 com Dra. Exemplo Um' });

    // Horas inteiras no cabeçalho, sem corte, e a marca do agora
    const horas = within(mapa).getByRole('columnheader', { name: 'Horas do dia' });
    expect(horas).toHaveTextContent('08:0009:0010:0011:0009:00');
    // Cada horário tem largura para o HH:MM inteiro
    const livre = within(mapa).getByLabelText('10:00, livre');
    expect(parseFloat(livre.style.width)).toBeGreaterThanOrEqual(50);
    expect(livre).toHaveTextContent('10:00');

    // Legenda: uma contagem por situação; clicar destaca e o botão de limpar aparece
    const legenda = within(painel).getByRole('group', { name: 'Legenda do mapa' });
    const confirmado = within(legenda).getByRole('button', { name: 'Confirmado: 1' });
    expect(within(legenda).getByRole('button', { name: 'Livre: 4' })).toHaveAttribute('aria-pressed', 'false');
    await u.click(confirmado);
    expect(confirmado).toHaveAttribute('aria-pressed', 'true');
    expect(livre.className).toMatch(/opacity-15/);
    await u.click(within(legenda).getByRole('button', { name: 'Limpar destaque' }));
    expect(confirmado).toHaveAttribute('aria-pressed', 'false');

    // Livres só com "Mostrar livres"; zoom de 30 min abre a grade
    expect(livre.className).toMatch(/text-transparent/);
    await u.click(within(painel).getByRole('button', { name: 'Mostrar livres' }));
    expect(within(mapa).getByLabelText('10:00, livre').className).not.toMatch(/text-transparent/);
    const larguraAntes = parseFloat(within(mapa).getByLabelText('10:00, livre').style.width);
    await u.click(within(painel).getByRole('button', { name: '30 min' }));
    expect(parseFloat(within(mapa).getByLabelText('10:00, livre').style.width)).toBeGreaterThan(larguraAntes);

    // Card ao passar o mouse e o agendamento ao clicar
    const btn = within(mapa).getByRole('button', { name: 'Ver agendamento de 09:00 com Dra. Exemplo Um' });
    await u.hover(btn);
    const card = await screen.findByRole('tooltip');
    for (const t of ['Confirmado', '09:00–10:00', 'Paciente Exemplo Sete', 'Convênio Exemplo · Plano Básico', 'Consulta cardiologia']) expect(card).toHaveTextContent(t);
    await u.click(btn);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(chamadas.some((c) => c.caminho === '/appointments/a7')).toBe(true));
  });

  it('muda o dia pelo panorama', async () => {
    const u = await abrirAgendamento();
    const painel = await screen.findByRole('region', { name: 'Panorama das agendas' });
    await u.click(within(painel).getByRole('button', { name: 'Próximo dia' }));
    await waitFor(() => expect(chamadas.at(-1)?.q.get('dia')).toBe('2030-03-05'));
    expect(within(painel).getByLabelText('Dia do panorama')).toHaveValue('2030-03-05');
  });

  it('depois da busca, o panorama sai e a grade única junta livres e ocupados, com contadores, legenda e ações', async () => {
    rotas['GET /availability'] = (q) => ({ corpo: { resultados: [resultado(
      q.get('profissional_id') === 'prof2' ? [] : [slot('prof1', '2030-03-04T13:00:00.000Z'), slot('prof1', '2030-03-04T14:00:00.000Z')],
    )] } });
    const ocupado = {
      ...linha('09:00', 12, 'confirmado'),
      agendamento: {
        id: 'a9', protocolo: 'AG-FICT-9', status: 'confirmado', encaixe: false, servico: 'Consulta cardiologia', plano: 'Convênio Exemplo · Plano Básico',
        status_financeiro: 'autorizado', paciente: { id: 'pac9', nome: 'Paciente Exemplo Nove', cpf: null, prontuario: 'P-0009', idade: 40, sexo: null },
      },
    };
    rotas['GET /schedule-day'] = (q) => ({ corpo: q.get('profissional_id') === 'prof1'
      ? { ...DETALHE, prestadores: [{ ...DETALHE.prestadores[0], linhas: [linha('08:00', 11, 'atendido', true), ocupado, linha('10:00', 13, 'livre'), linha('11:00', 14, 'livre')] }] }
      : { ...RESUMO, dia: q.get('dia') } });
    rotas['PATCH /appointments/a9/status'] = () => ({ corpo: { taxa: null } });
    const u = await abrirAgendamento();
    await u.type(screen.getByLabelText(/^Paciente/), 'Fictício{Enter}');
    await screen.findByText('Paciente Fictício');
    await u.selectOptions(await screen.findByLabelText(/^Especialidade/), 'CARD');
    await u.click(within(screen.getByRole('form', { name: 'Filtros da busca de horários' })).getByRole('button', { name: 'Buscar' }));

    const grade = await screen.findByRole('table', { name: 'Agenda de Dra. Exemplo Um em 04/03/2030' });
    expect(screen.queryByRole('region', { name: 'Panorama das agendas' })).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Legenda das situações' }).querySelectorAll('li')).toHaveLength(7);
    expect(screen.getByLabelText('Contadores do dia')).toHaveTextContent('4vagas2livres2ocupadas0bloqueadas');

    // Ocupado: paciente, idade/prontuário, serviço com duração e convênio/plano em duas linhas
    const linhaOcupada = within(grade).getByText('Paciente Exemplo Nove').closest('tr')!;
    for (const t of ['AG-FICT-9', '40 anos', 'P-0009', '60 min', 'Convênio Exemplo', 'Plano Básico']) expect(linhaOcupada).toHaveTextContent(t);
    // Livre e futuro: Agendar; passado: nada
    expect(within(grade).getByRole('button', { name: 'Agendar às 11:00' })).toBeInTheDocument();
    expect(within(grade).getAllByRole('button', { name: /^Agendar/ })).toHaveLength(2);

    // Menu Ações do ocupado: check-in chama a API
    await u.click(within(grade).getByRole('button', { name: 'Ações de Paciente Exemplo Nove, 09:00' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Chegada (senha)', 'Check-in', 'Falta', 'Cancelar']);
    await u.click(within(menu).getByRole('menuitem', { name: 'Check-in' }));
    await waitFor(() => expect(chamadas.find((c) => c.metodo === 'PATCH')?.corpo).toMatchObject({ status: 'em_atendimento' }));

    await u.click(within(grade).getByRole('button', { name: 'Agendar às 10:00' }));
    expect(await screen.findByRole('dialog', { name: 'Agendar Consulta cardiologia' })).toBeInTheDocument();
  });
});
