import { Suspense, lazy, useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Ban, CalendarCheck, CalendarClock, CalendarPlus, CircleDashed, LayoutGrid } from 'lucide-react';
import { buscarAgendaDoDia, type Prestador, type TipoAtendimento } from '@/api/agendamento';
import { useMe } from '@/app/sessao';
import { pode } from '@/app/papeis';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CardNumero } from '@/components/ui/numero';
import { CabecalhoPagina, Vazio } from '@/components/ui/pagina';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { diaBR, diaDaSemana, hojeEm } from '@/lib/datas';

const TIPOS: { id: TipoAtendimento; rotulo: string }[] = [
  { id: 'consulta', rotulo: 'Consultas' }, { id: 'exame', rotulo: 'Exames' }, { id: 'medicacao', rotulo: 'Medicação' },
];

// O ECharts só carrega quando há gráfico para mostrar (fica fora do pacote inicial).
const Grafico = lazy(() => import('@/components/ui/grafico').then((m) => ({ default: m.Grafico })));
const nome = (p: Prestador) => p.profissional?.nome ?? p.locais[0]?.sala ?? 'Agenda';

/** Início: números do dia das agendas (GET /schedule-day, sem nenhum dado de paciente) e atalho para o agendamento. */
export function PaginaInicio() {
  const me = useMe();
  const hoje = hojeEm(me.fuso_horario);
  const [tipo, setTipo] = useState<TipoAtendimento>('consulta');
  const hora = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: me.fuso_horario }).format(new Date()));
  const saudacao = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  const q = useQuery({ queryKey: ['agenda-dia', hoje, tipo, 'painel'], queryFn: () => buscarAgendaDoDia({ dia: hoje, tipo }) });

  const prest = useMemo(() => (q.data?.prestadores ?? []).filter((p) => p.totais.vagas > 0), [q.data]);
  const tot = prest.reduce((a, p) => ({
    vagas: a.vagas + p.totais.vagas, livres: a.livres + p.totais.livres, ocupadas: a.ocupadas + p.totais.ocupadas, bloqueadas: a.bloqueadas + p.totais.bloqueadas,
  }), { vagas: 0, livres: 0, ocupadas: 0, bloqueadas: 0 });
  const pct = (n: number) => (tot.vagas ? `${Math.round((n / tot.vagas) * 100)}% das vagas` : '');

  const top = useMemo(() => [...prest].sort((a, b) => b.totais.vagas - a.totais.vagas).slice(0, 10).reverse(), [prest]);
  const opcoes = useCallback((c: (t: string) => string) => ({
    grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: { type: 'value', splitLine: { lineStyle: { color: c('--line'), type: 'dashed' } } },
    yAxis: { type: 'category', data: top.map(nome), axisTick: { show: false }, axisLine: { lineStyle: { color: c('--line') } },
      axisLabel: { width: 150, overflow: 'truncate' } },
    series: [
      { name: 'Ocupadas', type: 'bar', stack: 't', data: top.map((p) => p.totais.ocupadas), itemStyle: { color: c('--brand') }, barWidth: 14 },
      { name: 'Livres', type: 'bar', stack: 't', data: top.map((p) => p.totais.livres), itemStyle: { color: c('--brand-soft') } },
      { name: 'Bloqueadas', type: 'bar', stack: 't', data: top.map((p) => p.totais.bloqueadas), itemStyle: { color: c('--line-strong'), borderRadius: [0, 4, 4, 0] } },
    ],
  }), [top]);

  return (
    <>
      <CabecalhoPagina titulo={me.tipo_acesso === 'usuario' ? `${saudacao}, ${me.nome.split(' ')[0]}` : saudacao}
        descricao={`${diaDaSemana(hoje)}, ${diaBR(hoje)} · as agendas de hoje no ${me.tenant}.`}
        acoes={pode(me.papel, ['recepcao']) ? <Button asChild><Link to="/agendamento"><CalendarPlus aria-hidden />Agendar</Link></Button> : null} />

      <Tabs value={tipo} onValueChange={(v) => setTipo(v as TipoAtendimento)} className="mb-4">
        <TabsList aria-label="Tipo de atendimento">{TIPOS.map((t) => <TabsTrigger key={t.id} value={t.id}>{t.rotulo}</TabsTrigger>)}</TabsList>
      </Tabs>

      {q.isPending ? (
        <div className="grid gap-gap sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-32" />)}</div>
      ) : q.isError ? (
        <Vazio icone={<CalendarClock />} titulo="Não deu para carregar as agendas de hoje" texto={(q.error as Error).message}
          acao={<Button variant="secondary" onClick={() => void q.refetch()}>Tentar de novo</Button>} />
      ) : !prest.length ? (
        <Vazio icone={<CalendarClock />} titulo="Nenhuma agenda aberta hoje para esse tipo" texto="Veja os outros tipos de atendimento acima." />
      ) : (
        <div className="grid gap-gap">
          <div className="grid gap-gap sm:grid-cols-2 xl:grid-cols-4">
            <CardNumero rotulo="Vagas hoje" valor={tot.vagas} tom="neutro" icone={<LayoutGrid />} detalhe={`em ${prest.length} agenda(s)`} />
            <CardNumero rotulo="Ocupadas" valor={tot.ocupadas} tom="confirmado" icone={<CalendarCheck />} detalhe={pct(tot.ocupadas)} />
            <CardNumero rotulo="Livres" valor={tot.livres} tom="livre" icone={<CircleDashed />} detalhe={pct(tot.livres)} />
            <CardNumero rotulo="Bloqueadas" valor={tot.bloqueadas} tom="cancelado" icone={<Ban />} detalhe={pct(tot.bloqueadas)} />
          </div>
          <Card>
            <CardHeader><div><CardTitle>Ocupação por agenda</CardTitle><CardDescription>As {top.length} maiores agendas de hoje</CardDescription></div></CardHeader>
            <CardContent>
              <Suspense fallback={<Skeleton className="h-[22rem]" />}>
                <Grafico className="h-[22rem]" opcoes={opcoes}
                  resumo={`Hoje: ${tot.ocupadas} vagas ocupadas, ${tot.livres} livres e ${tot.bloqueadas} bloqueadas em ${prest.length} agendas.`} />
              </Suspense>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
