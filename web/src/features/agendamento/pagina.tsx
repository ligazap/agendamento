import { useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router';
import { CalendarPlus, CalendarSearch, History, Route } from 'lucide-react';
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
import { Select } from '@/components/ui/field';
import { useAviso } from '@/components/ui/toast';
import { diaBR, diaDe, hojeEm, mesDe, nomeDoMes, periodoDoMes, somarMeses } from '@/lib/datas';
import { BarraPaciente } from './paciente';
import { abrirHistoricoEmNovaGuia } from '@/features/historico/abrir';
import { FILTROS_INICIAIS, FiltrosAgendamento, buscaValida, type Filtros } from './filtros';
import { CalendarioMes, ListaFeriados } from './calendario';
import { Avisos, contarAlertas } from './avisos';
import { agruparAgendas, prestadorDe, type Agenda } from './agendas';
import { GradeDoDia } from './grade';
import { AgendarHorario, type Marcacao } from './agendar';
import { PanoramaDoDia } from './panorama';
import { TTL } from './cache';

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
  const avisar = useAviso();

  const [filtros, setFiltros] = useState<Filtros>(FILTROS_INICIAIS);
  // Vindo da tela Pacientes ("Agendar"), o paciente já chega escolhido.
  const local = useLocation();
  const [paciente, setPaciente] = useState<Paciente | null>(() => (local.state as { paciente?: Paciente } | null)?.paciente ?? null);
  const [termo, setTermo] = useState('');
  const [listaPac, setListaPac] = useState<Paciente[] | null>(null);
  const [mes, setMes] = useState(mesDe(hoje));
  const [busca, setBusca] = useState<Omit<Filtros, 'aceita_particular'> | null>(null);
  const [agendaK, setAgendaK] = useState<string | null>(null);
  const [diaEscolhido, setDiaEscolhido] = useState('');
  const [cardsDia, setCardsDia] = useState('');
  const [marcacao, setMarcacao] = useState<Marcacao | null>(null);
  const [erroBusca, setErroBusca] = useState<string | null>(null);
  const campoPaciente = useRef<HTMLInputElement>(null);

  const catalogo = useQuery({ queryKey: ['catalogo'], queryFn: buscarCatalogo, staleTime: TTL.catalogo });
  const ano = Number(mes.slice(0, 4));
  const feriados = useQuery({ queryKey: ['feriados', ano], queryFn: () => buscarFeriados(ano), staleTime: Infinity, retry: false });

  // Busca do mês: período = de hoje (ou do dia 1) até o fim do mês; o paciente entra para cobertura e conflitos.
  const base: ParamsDisponibilidade | null = busca ? { ...busca, paciente_id: paciente?.id, ...periodoDoMes(mes, hoje) } : null;
  const qBusca = useQuery({
    queryKey: ['disponibilidade', 'busca', base],
    queryFn: ({ signal }) => buscarDisponibilidade({ ...base!, limite: 100, max_por_dia: 12 }, signal),
    enabled: !!base,
    staleTime: TTL.agenda,
    // Ao trocar de mês, as agendas do mês anterior ficam na tela enquanto o novo chega (o seletor não pisca)
    placeholderData: keepPreviousData,
  });
  const resultados = useMemo(() => qBusca.data?.resultados ?? [], [qBusca.data]);
  const comPacienteOuConvenio = !!paciente || !!busca?.convenio_id;
  const agendas = useMemo(() => agruparAgendas(resultados, catalogo.data, comPacienteOuConvenio), [resultados, catalogo.data, comPacienteOuConvenio]);
  const agenda: Agenda | null = agendas.find((a) => a.k === agendaK) ?? agendas[0] ?? null;

  const paramsAgenda = (a: Agenda): ParamsDisponibilidade => ({ ...base!, procedimento_id: a.procId, profissional_id: a.profId ?? undefined, especialidade: undefined });
  const daAgenda = (a: Agenda, slots: Slot[]) => slots.filter((s) => a.profId || prestadorDe(s) === a.prest);

  // Dias com vaga da agenda escolhida (amostra de até 3 horários por dia)
  const qAgenda = useQuery({
    queryKey: ['disponibilidade', 'agenda', base, agenda?.k],
    queryFn: ({ signal }) => buscarDisponibilidade({ ...paramsAgenda(agenda!), limite: 100, max_por_dia: 3 }, signal),
    enabled: !!base && !!agenda,
    staleTime: TTL.agenda,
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
    queryFn: ({ signal }) => buscarDisponibilidade({ ...paramsAgenda(agenda!), data_inicio: dia, data_fim: dia, limite: 100, max_por_dia: 50 }, signal),
    enabled: !!base && !!agenda && !!dia,
    staleTime: TTL.agenda,
  });
  const resDia = qDia.data?.resultados[0] ?? null;
  const slotsDia = agenda && resDia ? daAgenda(agenda, resDia.slots) : [];

  const diaDoPanorama = cardsDia || hoje;
  const avisosDe = agenda && qAgenda.data ? qAgenda.data.resultados : resultados;
  const nAlertas = contarAlertas(avisosDe, tz, !!paciente);

  const limparEscolhas = () => { setAgendaK(null); setDiaEscolhido(''); };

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
    // A agenda escolhida continua; só o dia volta para o primeiro com vaga do novo mês
    setMes(novo); setDiaEscolhido(''); setCardsDia('');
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
                onClick={() => { if (paciente) { if (!abrirHistoricoEmNovaGuia(paciente.id)) avisar('O navegador bloqueou a nova guia; libere as janelas deste site para abrir o histórico', { tipo: 'erro' }); } else { campoPaciente.current?.focus(); avisar('Escolha o paciente para ver o histórico', { tipo: 'info' }); } }}>
                <History aria-hidden />
              </Button>
            </Dica>
          </div>
        } />

      <Card>
        <CardContent className="grid gap-4 pt-pad">
          <BarraPaciente paciente={paciente} aoEscolher={setPaciente} aoTrocar={() => { setPaciente(null); setTermo(''); }}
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
                : !agenda ? 'Nenhuma agenda com vaga para esses filtros.'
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
              <PanoramaDoDia dia={diaDoPanorama} aoMudarDia={setCardsDia} hoje={hoje} tz={tz} tipo={filtros.tipo} especialidade={filtros.especialidade || undefined}
                profissional={filtros.profissional_id || undefined} podeMarcar={() => false} aoMarcar={() => undefined} />
            </>
          ) : qBusca.isPending ? (
            <div className="grid gap-2 rounded-lg border border-line bg-surface p-4" aria-busy="true" aria-label="Buscando as agendas">
              <Skeleton className="h-5 w-72" /><Skeleton className="h-4 w-48" />
              {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-row" />)}
            </div>
          ) : !agendas.length && !qBusca.isError ? (
            <Vazio icone={<CalendarSearch />} titulo={`Nenhuma agenda com vaga em ${nomeDoMes(mes)} para esses filtros`}
              texto="Veja a aba Avisos ou tente o próximo mês." acao={<Button variant="secondary" onClick={() => mudarMes(1)}>Próximo mês</Button>} />
          ) : agenda ? (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <label htmlFor="agenda-escolhida" className="text-sm font-medium text-ink">Agenda</label>
                {agendas.length > 1 ? (
                  <Select id="agenda-escolhida" value={agenda.k} onChange={(e) => { setAgendaK(e.target.value); setDiaEscolhido(''); }} className="w-auto min-w-64 max-w-full">
                    {agendas.map((a) => <option key={a.k} value={a.k}>{a.prest} · {a.serv} · {a.plano}{a.naoCoberto ? ' (não coberto)' : ''}</option>)}
                  </Select>
                ) : <span id="agenda-escolhida" className="text-sm text-ink-2">{agenda.prest} · {agenda.serv} · {agenda.plano}</span>}
                <span className="text-sm text-ink-3"><span className="tabular">{agendas.length}</span> agenda(s) com vaga {periodo}</span>
                {agenda.naoCoberto ? <Badge tom="aguardando">não coberto</Badge> : null}
              </div>
              {dia ? (
                <GradeDoDia agenda={agenda} dia={dia} tipo={busca.tipo} hoje={hoje} resultado={resDia} slots={slotsDia} carregando={qDia.isPending} tz={tz} aoAgendar={agendarSlot} />
              ) : (
                <p className="rounded-lg border border-dashed border-line-strong bg-surface/60 px-4 py-3 text-sm text-ink-2">
                  {qAgenda.isFetching ? 'Procurando os dias com vaga…' : `Sem vaga de ${agenda.prest} em ${nomeDoMes(mes)}. Veja o próximo mês.`}
                </p>
              )}
            </>
          ) : null}
        </div>
      </div>

      <AgendarHorario marcacao={marcacao} paciente={paciente} filtros={filtros} tz={tz} aoFechar={() => setMarcacao(null)} />
    </div>
  );
}
