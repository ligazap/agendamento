import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '@/App';
import { agruparAgendas } from './agendas';
import { FILTROS_INICIAIS, ajustar, buscaValida, listas } from './filtros';
import { periodoDoMes } from '@/lib/datas';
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

describe('regras dos filtros e das agendas (iguais ao front atual)', () => {
  it('filtra procedimentos e prestadores pela especialidade e apaga o que deixou de valer', () => {
    const f = { ...FILTROS_INICIAIS, especialidade: 'CARD', procedimento_id: 'p1', profissional_id: 'prof1' };
    expect(listas(CATALOGO, f).procedimentos.map((p) => p.id)).toEqual(['p1']);
    expect(listas(CATALOGO, f).profissionais.map((p) => p.id)).toEqual(['prof1', 'prof2']);
    const trocou = ajustar(CATALOGO, { ...f, especialidade: 'DERM' });
    expect(trocou.procedimento_id).toBeUndefined();
    expect(trocou.profissional_id).toBeUndefined();
    expect(listas(CATALOGO, { ...FILTROS_INICIAIS, tipo: 'medicacao' }).protocolos.map((p) => p.codigo)).toEqual(['PROT-A']);
  });

  it('só busca com especialidade, procedimento ou (na medicação) protocolo', () => {
    expect(buscaValida(FILTROS_INICIAIS)).toBe(false);
    expect(buscaValida({ ...FILTROS_INICIAIS, especialidade: 'CARD' })).toBe(true);
    expect(buscaValida({ ...FILTROS_INICIAIS, tipo: 'medicacao', protocolo: 'PROT-A' })).toBe(true);
  });

  it('agrupa os horários em agendas por serviço e prestador', () => {
    const ags = agruparAgendas([resultado(SLOTS)], CATALOGO, true);
    expect(ags.map((a) => [a.prest, a.esp, a.plano, a.proxima])).toEqual([
      ['Dr. Exemplo Dois', 'Cardiologia', 'Convênio Exemplo · Plano Básico', '2030-03-07T14:00:00.000Z'],
      ['Dra. Exemplo Um', 'Cardiologia', 'Convênio Exemplo · Plano Básico', '2030-03-06T13:00:00.000Z'],
    ]);
  });

  it('o período do mês começa hoje no mês atual e no dia 1 nos seguintes', () => {
    expect(periodoDoMes('2030-03', '2030-03-04')).toEqual({ data_inicio: '2030-03-04', data_fim: '2030-03-31' });
    expect(periodoDoMes('2030-04', '2030-03-04')).toEqual({ data_inicio: '2030-04-01', data_fim: '2030-04-30' });
  });
});

async function abrirAgendamento() {
  window.history.pushState({}, '', '/app/agendamento');
  const u = userEvent.setup();
  render(<App />);
  await screen.findByRole('heading', { name: 'Agendamento ambulatorial' }, { timeout: 8000 }); // tela carregada sob demanda
  return u;
}

describe('tela de agendamento', () => {
  it('busca, escolhe a agenda, vê os dias com vaga e agenda com justificativa de duplicidade', async () => {
    let tentativas = 0;
    rotas['POST /appointments'] = () => {
      tentativas++;
      if (tentativas === 1) return { status: 409, corpo: { erro: { codigo: 'AGENDAMENTO_DUPLICADO', mensagem: 'O paciente já tem esse serviço na semana.' } } };
      return { status: 201, corpo: {
        id: 'ag1', protocolo: 'AG-FICT-1', status: 'agendado', inicio: SLOTS[0].inicio, inicio_local: SLOTS[0].inicio,
        procedimento: { nome: 'Consulta cardiologia' }, paciente: { nome: PACIENTE.nome }, local: { sala: 'Sala 1' }, profissional: { nome: 'Dra. Exemplo Um' },
        mensagem_whatsapp: 'Mensagem fictícia',
      } };
    };
    const u = await abrirAgendamento();

    await u.type(screen.getByLabelText(/^Paciente/), 'Fictício{Enter}');
    expect(await screen.findByText('Paciente Fictício')).toBeInTheDocument();

    await u.selectOptions(await screen.findByLabelText(/^Especialidade/), 'CARD');
    await u.click(within(screen.getByRole('form', { name: 'Filtros da busca de horários' })).getByRole('button', { name: 'Buscar' }));

    const busca = chamadas.find((c) => c.caminho === '/availability');
    expect(busca?.q.get('especialidade')).toBe('CARD');
    expect(busca?.q.get('paciente_id')).toBe('pac1');
    expect(busca?.q.get('data_inicio')).toBe('2030-03-04');
    expect(busca?.q.get('data_fim')).toBe('2030-03-31');

    // Duas agendas: a primeira já vem escolhida e o seletor troca
    const seletor = await screen.findByRole('combobox', { name: 'Agenda' });
    expect(within(seletor).getAllByRole('option')).toHaveLength(2);
    await u.selectOptions(seletor, within(seletor).getByRole('option', { name: /^Dra\. Exemplo Um/ }));

    // Dia com vaga fica verde e é escolhido sozinho; os horários do dia aparecem
    expect(await screen.findByRole('gridcell', { name: /^6 de março, 2 vaga/ })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByRole('button', { name: 'Agendar às 10:00' })).toBeInTheDocument();
    const doDia = chamadas.filter((c) => c.caminho === '/availability' && c.q.get('data_inicio') === '2030-03-06' && c.q.get('data_fim') === '2030-03-06');
    expect(doDia.at(-1)?.q.get('profissional_id')).toBe('prof1');

    await u.click(screen.getByRole('button', { name: 'Agendar às 10:00' }));
    const modal = await screen.findByRole('dialog', { name: 'Agendar Consulta cardiologia' });
    await u.click(within(modal).getByRole('button', { name: 'Agendar' }));

    const dispensa = await screen.findByRole('dialog', { name: 'Marcar mesmo assim?' });
    expect(within(dispensa).getByText(/já tem esse serviço/)).toBeInTheDocument();
    await u.type(within(dispensa).getByLabelText(/Justificativa/), 'Retorno pedido pelo médico');
    await u.click(within(dispensa).getByRole('button', { name: 'Marcar com justificativa' }));

    expect(await screen.findByRole('dialog', { name: 'Agendamento feito' })).toHaveTextContent('AG-FICT-1');
    const posts = chamadas.filter((c) => c.metodo === 'POST' && c.caminho === '/appointments');
    expect(posts).toHaveLength(2);
    expect(posts[1].corpo).toMatchObject({ slot_token: SLOTS[0].slot_token, paciente: { id: 'pac1' }, duplicidade_dispensa: 'Retorno pedido pelo médico' });
    expect(posts[0].cabecalhos.get('idempotency-key')).toBeTruthy();
  });

  it('trocar de aba ou voltar a um mês já visto não refaz a busca, e a agenda escolhida continua', async () => {
    const u = await abrirAgendamento();
    await u.selectOptions(await screen.findByLabelText(/^Especialidade/), 'CARD');
    await u.click(within(screen.getByRole('form', { name: 'Filtros da busca de horários' })).getByRole('button', { name: 'Buscar' }));
    const seletor = await screen.findByRole('combobox', { name: 'Agenda' });
    await u.selectOptions(seletor, within(seletor).getByRole('option', { name: /^Dra\. Exemplo Um/ }));
    await screen.findByRole('button', { name: 'Agendar às 10:00' });
    const total = () => chamadas.filter((c) => c.caminho === '/availability' || c.caminho === '/schedule-day').length;

    const antes = total();
    await u.click(screen.getByRole('tab', { name: 'Feriados' }));
    await u.click(screen.getByRole('tab', { name: /^Avisos/ }));
    expect(total()).toBe(antes);

    // Abril e de volta a março: março sai do cache, sem nova busca
    await u.click(screen.getByRole('button', { name: /Próximo mês/ }));
    await waitFor(() => expect(chamadas.some((c) => c.caminho === '/availability' && c.q.get('data_inicio') === '2030-04-01')).toBe(true));
    expect(screen.getByRole('combobox', { name: 'Agenda' })).toHaveDisplayValue(/^Dra\. Exemplo Um/);
    const emAbril = chamadas.filter((c) => c.caminho === '/availability').length;
    await u.click(screen.getByRole('button', { name: /Mês anterior/ }));
    expect(await screen.findByRole('button', { name: 'Agendar às 10:00' })).toBeInTheDocument();
    expect(chamadas.filter((c) => c.caminho === '/availability')).toHaveLength(emAbril);
  });

  it('não busca sem especialidade nem procedimento', async () => {
    const u = await abrirAgendamento();
    await screen.findByRole('option', { name: 'Cardiologia' });
    await u.click(within(screen.getByRole('form', { name: 'Filtros da busca de horários' })).getByRole('button', { name: 'Buscar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Selecione a especialidade/);
    expect(chamadas.some((c) => c.caminho === '/availability')).toBe(false);
  });

  it('abre o histórico do paciente numa guia nova', async () => {
    rotas['GET /patients/pac1/appointments'] = () => ({ corpo: {
      paciente: { nome: PACIENTE.nome, prontuario: 'P-0001' }, total: 1,
      agendamentos: [{ inicio: '2030-02-10T12:00:00.000Z', tipo: 'consulta', status: 'faltou', servico: 'Consulta cardiologia', plano: 'Plano Básico',
        protocolo: 'AG-FICT-0', especialidade: 'Cardiologia', prestador: { nome: 'Dra. Exemplo Um' }, atualizado_por: 'Ana Teste', atualizado_em: '2030-02-10T15:00:00.000Z' }],
    } });
    const u = await abrirAgendamento();
    await u.type(screen.getByLabelText(/^Paciente/), 'Fictício{Enter}');
    const abrir = vi.spyOn(window, 'open').mockReturnValue({ opener: window } as unknown as Window);
    await screen.findByText('Paciente Fictício');
    await u.click(await screen.findByRole('button', { name: /Histórico/ }));
    expect(abrir).toHaveBeenCalledWith('/app/pacientes/pac1/historico-agendamentos', '_blank');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    abrir.mockRestore();
  });

  it('CPF válido completo busca o paciente sozinho, uma vez só, e guarda em cache', async () => {
    const u = await abrirAgendamento();
    const campo = screen.getByLabelText(/^Paciente/);
    await u.type(campo, '111.444.777-35'); // sem Enter
    expect(await screen.findByRole('button', { name: /Trocar paciente/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Paciente localizado')).toBeInTheDocument();
    expect(screen.getByText(/P-0001/)).toBeInTheDocument();
    const buscas = () => chamadas.filter((c) => c.caminho === '/patients');
    expect(buscas()).toHaveLength(1);
    expect(buscas()[0]!.q.get('busca')).toBe('11144477735');
    // a faixa antiga (nascimento, CNS…) saiu
    expect(screen.queryByText('Nascimento')).toBeNull();
    // trocar e digitar o mesmo CPF não chama a API de novo (cache de 5 min)
    await u.click(screen.getByRole('button', { name: /Trocar paciente/ }));
    await u.type(screen.getByLabelText(/^Paciente/), '11144477735');
    await screen.findByRole('button', { name: /Trocar paciente/ });
    expect(buscas()).toHaveLength(1);
  });

  it('CPF não encontrado oferece cadastrar (com o CPF preenchido) ou limpar', async () => {
    rotas['GET /patients'] = () => ({ corpo: { pacientes: [] } });
    const u = await abrirAgendamento();
    await u.type(screen.getByLabelText(/^Paciente/), '11144477735');
    expect(await screen.findByText(/Nenhum paciente com o CPF/)).toHaveTextContent('111.444.777-35');
    await u.click(screen.getByRole('button', { name: /Cadastrar paciente/ }));
    const modal = await screen.findByRole('dialog');
    expect(within(modal).getByLabelText(/^CPF/)).toHaveValue('111.444.777-35');
    await u.keyboard('{Escape}');
    await u.click(screen.getByRole('button', { name: 'Limpar' }));
    expect(screen.getByLabelText(/^Paciente/)).toHaveValue('');
    expect(screen.queryByText(/Nenhum paciente com o CPF/)).toBeNull();
  });

  it('avisa CPF com dígito errado e não chama a API', async () => {
    const u = await abrirAgendamento();
    await u.type(screen.getByLabelText(/^Paciente/), '111.444.777-36');
    expect(await screen.findByText('CPF inválido: confira os dígitos.')).toBeInTheDocument();
    expect(chamadas.some((c) => c.caminho === '/patients')).toBe(false);
  });

  it('as ações do cabeçalho são ícones com nome acessível', async () => {
    await abrirAgendamento();
    const grupo = screen.getByRole('group', { name: 'Atalhos do agendamento' });
    for (const nome of ['Encaixe', 'Jornada multidisciplinar', 'Histórico de pacientes'])
      expect(within(grupo).getByRole('button', { name: nome })).toBeInTheDocument();
    expect(within(grupo).getByRole('button', { name: 'Histórico de pacientes' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('esconde o agendamento de quem não é da recepção', async () => {
    rotas['GET /me'] = () => ({ corpo: { ...ME, papel: 'farmacia' } });
    window.history.pushState({}, '', '/app/agendamento');
    render(<App />);
    expect(await screen.findByText(/não tem acesso a esta tela/, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Agendamento' })).toBeNull();
  });
});

describe('início', () => {
  it('mostra os números das agendas de hoje, sem dado de paciente', async () => {
    rotas['GET /schedule-day'] = () => ({ corpo: { dia: '2030-03-04', prestadores: [
      { profissional: { id: 'prof1', nome: 'Dra. Exemplo Um' }, locais: [{ sala: 'Sala 1' }], proximos: [], totais: { vagas: 20, livres: 5, ocupadas: 14, bloqueadas: 1 } },
      { profissional: { id: 'prof2', nome: 'Dr. Exemplo Dois' }, locais: [{ sala: 'Sala 2' }], proximos: [], totais: { vagas: 10, livres: 10, ocupadas: 0, bloqueadas: 0 } },
    ] } });
    window.history.pushState({}, '', '/app/');
    render(<App />);
    expect(await screen.findByText('em 2 agenda(s)')).toBeInTheDocument();
    expect(screen.getByText('47% das vagas')).toBeInTheDocument(); // 14 de 30 ocupadas
    expect(chamadas.find((c) => c.caminho === '/schedule-day')?.q.get('dia')).toBe('2030-03-04');
    expect(screen.getByRole('link', { name: 'Agendar' })).toHaveAttribute('href', '/app/agendamento');
  });
});
