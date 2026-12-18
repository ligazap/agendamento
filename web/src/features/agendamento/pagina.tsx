import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router';
import { CalendarPlus, CalendarSearch, ChevronDown, History, Route } from 'lucide-react';
import {
  buscarCatalogo, buscarDisponibilidade, buscarFeriados, buscarPacientes, type Paciente, type ParamsDisponibilidade, type Slot,
} from '@/api/agendamento';
import { useMe } from '@/app/sessao';
import { abrirNoSistemaAtual } from '@/app/legado';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dica } from '@/components/ui/dica';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CabecalhoPagina, Vazio } from '@/components/ui/pagina';
import { useAviso } from '@/components/ui/toast';
import { diaBR, diaDe, hojeEm, mesDe, nomeDoMes, periodoDoMes, somarMeses } from '@/lib/datas';
import { BarraPaciente, HistoricoPaciente } from './paciente';
import { FILTROS_INICIAIS, FiltrosAgendamento, buscaValida, type Filtros } from './filtros';
import { CalendarioMes, ListaFeriados } from './calendario';
import { Avisos, contarAlertas } from './avisos';
import { TabelaAgendas, agruparAgendas, prestadorDe, type Agenda } from './agendas';
import { AgendaCompletaDoDia, CardsDoDia, Horarios } from './dia';
import { AgendarHorario, type Marcacao } from './agendar';
import { PanoramaDoDia } from './panorama';

const semFiltroLocal = ({ aceita_particular: _a, ...f }: Filtros) => f;

/**
 * Agendamento ambulatorial (ADR-221, 222 e 223), com as mesmas regras do front atual:
 * filtros → Buscar → agendas com vaga → dias com vaga no calendário do mês → horários do dia → agendar.
 * Só usa GET /availability, /schedule-day, /holidays, /patients e POST /appointments.
 */
export function PaginaAgendamento() {
  const me = useMe();
  const tz = me.fuso_horario;
  const hoje = hojeEm(tz);
  const cliente = useQueryClient();
  const avisar = useAviso();

  const [filtros, setFiltros] = useState<Filtros>(FILTROS_INICIAIS);
  // Vindo da tela Pacientes ("Agendar"), o paciente já chega escolhido.
  const local = useLocation();
  const [paciente, setPaciente] = useState<Paciente | null>(() => (local.state as { paciente?: Paciente } | null)?.paciente ?? null);
  const [termo, setTermo] = useState('');
  const [listaPac, setListaPac] = useState<Paciente[] | null>(null);
  const [historico, setHistorico] = useState(false);
  const [mes, setMes] = useState(mesDe(hoje));
  const [busca, setBusca] = useState<Omit<Filtros, 'aceita_particular'> | null>(null);
  const [agendaK, setAgendaK] = useState<string | null>(null);
  const [diaEscolhido, setDiaEscolhido] = useState('');
  const [cardsDia, setCardsDia] = useState('');
  const [vistaDia, setVistaDia] = useState('mapa');
  const [agendaDiaAberta, setAgendaDiaAberta] = useState(false);
  const [marcacao, setMarcacao] = useState<Marcacao | null>(null);
  const [erroBusca, setErroBusca] = useState<string | null>(null);
  const campoPaciente = useRef<HTMLInputElement>(null);

  const catalogo = useQuery({ queryKey: ['catalogo'], queryFn: buscarCatalogo, staleTime: 5 * 60_000 });
  const ano = Number(mes.slice(0, 4));
  const feriados = useQuery({ queryKey: ['feriados', ano], queryFn: () => buscarFeriados(ano), staleTime: Infinity, retry: false });

  // Busca do mês: período = de hoje (ou do dia 1) até o fim do mês; o paciente entra para cobertura e conflitos.
  const base: ParamsDisponibilidade | null = busca ? { ...busca, paciente_id: paciente?.id, ...periodoDoMes(mes, hoje) } : null;
  const qBusca = useQuery({
    queryKey: ['disponibilidade', 'busca', base],
    queryFn: () => buscarDisponibilidade({ ...base!, limite: 100, max_por_dia: 12 }),
    enabled: !!base,
  });
  const resultados = useMemo(() => qBusca.data?.resultados ?? [], [qBusca.data]);
  const comPacienteOuConvenio = !!paciente || !!busca?.convenio_id;
  const agendas = useMemo(() => agruparAgendas(resultados, catalogo.data, comPacienteOuConvenio), [resultados, catalogo.data, comPacienteOuConvenio]);
  const agenda: Agenda | null = agendas.find((a) => a.k === agendaK) ?? (agendas.length === 1 ? agendas[0] : null);

  const paramsAgenda = (a: Agenda): ParamsDisponibilidade => ({ ...base!, procedimento_id: a.procId, profissional_id: a.profId ?? undefined, especialidade: undefined });
  const daAgenda = (a: Agenda, slots: Slot[]) => slots.filter((s) => a.profId || prestadorDe(s) === a.prest);

  // Dias com vaga da agenda escolhida (amostra de até 3 horários por dia)
  const qAgenda = useQuery({
    queryKey: ['disponibilidade', 'agenda', base, agenda?.k],
    queryFn: () => buscarDisponibilidade({ ...paramsAgenda(agenda!), limite: 100, max_por_dia: 3 }),
    enabled: !!base && !!agenda,
  });
  const vagas = useMemo(() => {
    const m = new Map<string, number>();
    const r = qAgenda.data?.resultados[0];
    if (r && agenda) for (const s of daAgenda(agenda, r.slots)) { const d = diaDe(s.inicio, tz); m.set(d, (m.get(d) ?? 0) + 1); }
    return m;
  }, [qAgenda.data, agenda, tz]);
  const dia = diaEscolhido && vagas.has(diaEscolhido) ? diaEscolhido : [...vagas.keys()].sort()[0] ?? '';

  // Horários do dia escolhido
  const qDia = useQuery({
    queryKey: ['disponibilidade', 'dia', base, agenda?.k, dia],
    queryFn: () => buscarDisponibilidade({ ...paramsAgenda(agenda!), data_inicio: dia, data_fim: dia, limite: 100, max_por_dia: 50 }),
    enabled: !!base && !!agenda && !!dia,
  });
  const resDia = qDia.data?.resultados[0] ?? null;
  const slotsDia = agenda && resDia ? daAgenda(agenda, resDia.slots) : [];

  const primeiraVaga = agendas.map((a) => diaDe(a.proxima, tz)).sort()[0] ?? '';
  const diaDosCards = cardsDia || dia || primeiraVaga || hoje;
  const avisosDe = agenda && qAgenda.data ? qAgenda.data.resultados : resultados;
  const nAlertas = contarAlertas(avisosDe, tz, !!paciente);

  const limparEscolhas = () => { setAgendaK(null); setDiaEscolhido(''); setAgendaDiaAberta(false); };

  const buscar = async () => {
    setErroBusca(null);
    if (!paciente && termo.trim().length >= 2) {
      const { pacientes } = await buscarPacientes(termo.trim()).catch((e) => { setErroBusca((e as Error).message); return { pacientes: null }; });
      if (!pacientes) return;
      if (pacientes.length === 0) { setErroBusca('Nenhum paciente com esse CPF, nome ou telefone. Apague o campo Paciente para buscar sem paciente.'); return; }
      if (pacientes.length > 1) { setListaPac(pacientes); setErroBusca('Escolha o paciente na lista, embaixo do campo Paciente.'); return; }
      setPaciente(pacientes[0]); setTermo(''); setListaPac(null);
    }
    if (!buscaValida(filtros)) { setErroBusca('Selecione a especialidade (ou o procedimento) e clique em Buscar.'); return; }
    limparEscolhas();
    setCardsDia('');
    setBusca(semFiltroLocal(filtros));
  };

  const mudarMes = (n: number) => {
    const novo = somarMeses(mes, n);
    if (novo < mesDe(hoje)) return;
    setMes(novo); limparEscolhas(); setCardsDia('');
  };

  const escolherAgenda = (a: Agenda, d = '') => { setAgendaK(a.k); setDiaEscolhido(d); };
  const agendaDoProf = (profId: string) => {
    const ags = agendas.filter((a) => a.profId === profId);
    return ags.find((a) => a.procId === busca?.procedimento_id) ?? ags[0];
  };

  /** Clique num horário do card: abre a agenda do prestador no dia e já pede o agendamento. */
  const marcarPeloCard = async (profId: string, inicio: string) => {
    const a = agendaDoProf(profId);
    if (!a || !base) { avisar('Esse prestador não tem vaga para o serviço buscado', { tipo: 'erro', texto: 'Mude o procedimento e busque de novo.' }); return; }
    const d = diaDe(inicio, tz);
    escolherAgenda(a, d);
    try {
      const data = await cliente.fetchQuery({
        queryKey: ['disponibilidade', 'dia', base, a.k, d],
        queryFn: () => buscarDisponibilidade({ ...paramsAgenda(a), data_inicio: d, data_fim: d, limite: 100, max_por_dia: 50 }),
      });
      const r = data.resultados[0];
      const s = r && daAgenda(a, r.slots).find((x) => Date.parse(x.inicio) === Date.parse(inicio));
      if (r && s) setMarcacao({ resultado: r, slot: s });
      else avisar('Esse horário não cabe no serviço buscado', { tipo: 'erro', texto: 'Duração ou regra da agenda. Escolha um dos horários da lista.' });
    } catch (e) { avisar('Não deu para abrir o horário', { tipo: 'erro', texto: (e as Error).message }); }
  };

  const agendarSlot = (s: Slot) => resDia && setMarcacao({ resultado: resDia, slot: s });
  const periodo = base ? `de ${diaBR(base.data_inicio)} a ${diaBR(base.data_fim)}` : '';

  return (
    <div className="grid gap-5">
      <CabecalhoPagina titulo="Agendamento ambulatorial" trilha="Início › Novo agendamento" className="mb-0 items-center"
        acoes={
          <div role="group" aria-label="Atalhos do agendamento" className="flex gap-1.5">
            <Dica texto="Encaixe (abre no sistema atual)">
              <Button variant="secondary" size="icon" aria-label="Encaixe" onClick={() => abrirNoSistemaAtual('novo')}><CalendarPlus aria-hidden /></Button>
            </Dica>
            <Dica texto="Jornada multidisciplinar (abre no sistema atual)">
              <Button variant="secondary" size="icon" aria-label="Jornada multidisciplinar" onClick={() => abrirNoSistemaAtual('novo')}><Route aria-hidden /></Button>
            </Dica>
            <Dica texto={paciente ? `Histórico de ${paciente.nome}` : 'Histórico de pacientes: escolha o paciente primeiro'}>
              <Button variant="secondary" size="icon" aria-label="Histórico de pacientes" aria-disabled={!paciente || undefined}
                className={paciente ? undefined : 'opacity-55'}
                onClick={() => { if (paciente) setHistorico(true); else { campoPaciente.current?.focus(); avisar('Escolha o paciente para ver o histórico', { tipo: 'info' }); } }}>
                <History aria-hidden />
              </Button>
            </Dica>
          </div>
        } />

      <Card>
        <CardContent className="grid gap-4 pt-pad">
          <BarraPaciente paciente={paciente} aoEscolher={setPaciente} aoTrocar={() => { setPaciente(null); setHistorico(false); setTermo(''); }}
            termo={termo} aoMudarTermo={setTermo} lista={listaPac} aoMudarLista={setListaPac} campoRef={campoPaciente} />
          <FiltrosAgendamento catalogo={catalogo.data} filtros={filtros} aoMudar={setFiltros} aoBuscar={() => void buscar()} buscando={qBusca.isFetching}
            aoLimpar={() => { setFiltros(FILTROS_INICIAIS); setBusca(null); limparEscolhas(); setErroBusca(null); }} />
          {erroBusca ? <p role="alert" className="rounded-md bg-[var(--st-urgente-bg)] px-3 py-2 text-sm text-[var(--st-urgente)]">{erroBusca}</p> : null}
          {qBusca.isError ? <p role="alert" className="rounded-md bg-[var(--st-urgente-bg)] px-3 py-2 text-sm text-[var(--st-urgente)]">{(qBusca.error as Error).message}</p> : null}
        </CardContent>
      </Card>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(300px,360px)_1fr]">
        <aside className="grid gap-5 lg:sticky lg:top-6">
          <Card><CardContent className="pt-pad">
            <CalendarioMes mes={mes} hoje={hoje} vagas={vagas} feriados={feriados.data?.feriados ?? []} selecionado={dia}
              aoEscolher={(d) => setDiaEscolhido(d)} aoMudarMes={mudarMes} carregando={qAgenda.isFetching} />
            <p className="mt-3 text-xs text-ink-3">
              {!busca ? 'Os dias com vaga aparecem em verde depois da busca e da escolha da agenda.'
                : !agenda ? 'Escolha uma agenda na lista para ver os dias com vaga.'
                : vagas.size ? 'Escolha um dia verde.' : qAgenda.isFetching ? 'Procurando os dias com vaga…' : `${agenda.prest} não tem vaga em ${nomeDoMes(mes)}. Veja o próximo mês.`}
            </p>
          </CardContent></Card>
          <Card><CardContent className="pt-pad">
            <Tabs defaultValue="avisos">
              <TabsList aria-label="Informações da busca">
                <TabsTrigger value="avisos">Avisos{nAlertas ? <Badge tom="aguardando" className="ml-1.5">{nAlertas}</Badge> : null}</TabsTrigger>
                <TabsTrigger value="feriados">Feriados</TabsTrigger>
              </TabsList>
              <TabsContent value="avisos"><Avisos resultados={busca ? avisosDe : []} tz={tz} comPaciente={!!paciente} /></TabsContent>
              <TabsContent value="feriados"><ListaFeriados mes={mes} feriados={feriados.data?.feriados ?? []} /></TabsContent>
            </Tabs>
          </CardContent></Card>
        </aside>

        <div className="grid min-w-0 gap-5">
          {!busca ? (
            <>
              <p className="flex items-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface/60 px-4 py-3 text-sm text-ink-2">
                <CalendarSearch className="size-4 shrink-0 text-brand" aria-hidden />
                Selecione uma especialidade (ou um procedimento) e clique em Buscar para marcar. Enquanto isso, veja como estão as agendas.
              </p>
              <PanoramaDoDia dia={diaDosCards} aoMudarDia={setCardsDia} hoje={hoje} tz={tz} tipo={filtros.tipo} especialidade={filtros.especialidade || undefined}
                profissional={filtros.profissional_id || undefined} podeMarcar={() => false} aoMarcar={() => undefined} />
            </>
          ) : qBusca.isPending ? (
            <div className="grid gap-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-row" />)}</div>
          ) : !agendas.length && !qBusca.isError ? (
            <Vazio icone={<CalendarSearch />} titulo={`Nenhuma agenda com vaga em ${nomeDoMes(mes)} para esses filtros`}
              texto="Veja a aba Avisos ou tente o próximo mês." acao={<Button variant="secondary" onClick={() => mudarMes(1)}>Próximo mês</Button>} />
          ) : agendas.length ? (
            <>
              <section className="grid gap-3" aria-labelledby="titulo-agendas">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <h2 id="titulo-agendas" className="text-lg font-semibold text-ink"><span className="tabular">{agendas.length}</span> agenda(s) com vaga</h2>
                  <p className="text-sm text-ink-3">{periodo} · escolha uma linha para ver os dias e os horários</p>
                </div>
                <TabelaAgendas agendas={agendas} selecionada={agenda?.k ?? null} aoEscolher={(a) => escolherAgenda(a)} tz={tz} />
              </section>

              {agenda ? (
                <Card><CardContent className="grid gap-5 pt-pad">
                  {dia ? <Horarios agenda={agenda} dia={dia} resultado={resDia} slots={slotsDia} carregando={qDia.isPending} tz={tz} aoAgendar={agendarSlot} />
                    : <p className="text-sm text-ink-3">{qAgenda.isFetching ? 'Procurando os dias com vaga…' : `Sem vaga de ${agenda.prest} em ${nomeDoMes(mes)}.`}</p>}
                  {agenda.profId && dia ? (
                    <div className="rounded-lg border border-line">
                      <button type="button" onClick={() => setAgendaDiaAberta(!agendaDiaAberta)} aria-expanded={agendaDiaAberta}
                        className="flex w-full items-center gap-2 px-4 py-3 text-left font-medium text-ink hover:bg-surface-2">
                        <ChevronDown className={`size-4 transition-transform ${agendaDiaAberta ? '' : '-rotate-90'}`} aria-hidden />
                        Agenda completa do dia: todos os horários, com a situação de cada um
                      </button>
                      {agendaDiaAberta ? (
                        <div className="border-t border-line p-4">
                          <AgendaCompletaDoDia dia={dia} tipo={busca.tipo} profId={agenda.profId} slots={slotsDia} tz={tz} aoAgendar={agendarSlot} />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </CardContent></Card>
              ) : null}

              <Tabs value={vistaDia} onValueChange={setVistaDia}>
                <TabsList aria-label="Como ver as agendas do dia">
                  <TabsTrigger value="mapa">Panorama do dia</TabsTrigger>
                  <TabsTrigger value="cartoes">Cartões por prestador</TabsTrigger>
                </TabsList>
                <TabsContent value="mapa">
                  <PanoramaDoDia dia={diaDosCards} aoMudarDia={setCardsDia} hoje={hoje} tz={tz} tipo={busca.tipo} especialidade={busca.especialidade}
                    profissional={busca.profissional_id} podeMarcar={(p) => !!agendaDoProf(p)} aoMarcar={(p, i) => void marcarPeloCard(p, i)} />
                </TabsContent>
                <TabsContent value="cartoes">
                  <CardsDoDia dia={diaDosCards} aoMudarDia={setCardsDia} hoje={hoje} tipo={busca.tipo} especialidade={busca.especialidade}
                    profissional={busca.profissional_id} agendas={agendas} aoMarcar={(p, i) => void marcarPeloCard(p, i)}
                    aoVer={(p) => { const a = agendaDoProf(p); if (a) { escolherAgenda(a, diaDosCards); setAgendaDiaAberta(true); } }} />
                </TabsContent>
              </Tabs>
            </>
          ) : null}
        </div>
      </div>

      {paciente ? <HistoricoPaciente paciente={paciente} tz={tz} aberto={historico} aoMudar={setHistorico} /> : null}
      <AgendarHorario marcacao={marcacao} paciente={paciente} filtros={filtros} tz={tz} aoFechar={() => setMarcacao(null)} />
    </div>
  );
}
