import { useCallback, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { CalendarCheck, CircleDashed, Stethoscope, UserX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Modal } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAviso } from '@/components/ui/toast';
import { CardNumero } from '@/components/ui/numero';
import { Grafico } from '@/components/ui/grafico';
import { CabecalhoPagina } from '@/components/ui/pagina';
import { usePreferencias } from '@/app/preferencias';

// Dados fictícios só para mostrar os componentes (nenhum paciente real).
interface Linha { hora: string; paciente: string; servico: string; status: string }
const LINHAS: Linha[] = [
  { hora: '08:00', paciente: 'Paciente Exemplo A', servico: 'Consulta oncologia', status: 'confirmado' },
  { hora: '08:30', paciente: 'Paciente Exemplo B', servico: 'Retorno', status: 'agendado' },
  { hora: '09:00', paciente: 'Paciente Exemplo C', servico: 'Consulta oncologia', status: 'em_atendimento' },
  { hora: '09:30', paciente: '—', servico: '—', status: 'livre' },
  { hora: '10:00', paciente: 'Paciente Exemplo D', servico: 'Primeira consulta', status: 'faltou' },
  { hora: '10:30', paciente: 'Paciente Exemplo E', servico: 'Parecer', status: 'cancelado' },
];
const COLUNAS: ColumnDef<Linha, unknown>[] = [
  { accessorKey: 'hora', header: 'Hora', meta: { className: 'w-20 font-semibold' } },
  { accessorKey: 'paciente', header: 'Paciente' },
  { accessorKey: 'servico', header: 'Serviço', meta: { filtro: true } },
  { accessorKey: 'status', header: 'Situação', cell: (c) => <StatusBadge status={c.getValue() as string} />, meta: { filtro: true } },
];
const TOKENS = ['--brand', '--brand-strong', '--brand-soft', '--pulse', '--accent', '--surface', '--surface-2', '--line', '--ink', '--ink-2', '--ink-3'];
const SITUACOES = ['confirmado', 'agendado', 'presente', 'reservado', 'urgente', 'em_atendimento', 'atendido', 'faltou', 'cancelado', 'reagendado', 'bloqueado', 'livre'];

/** Vitrine do sistema de design: cores, status, componentes e os dois modos (claro/escuro, confortável/compacto). */
export function PaginaDesign() {
  const avisar = useAviso();
  const [modal, setModal] = useState(false);
  const { setTema, escuroAtivo, densidade, setDensidade } = usePreferencias();
  const opcoes = useCallback((c: (t: string) => string) => ({
    grid: { left: 8, right: 8, top: 16, bottom: 24, containLabel: true },
    xAxis: { type: 'category', data: ['07h', '08h', '09h', '10h', '11h', '13h', '14h', '15h', '16h'], axisLine: { lineStyle: { color: c('--line') } }, axisTick: { show: false } },
    yAxis: { type: 'value', splitLine: { lineStyle: { color: c('--line'), type: 'dashed' } } },
    series: [
      { name: 'Ocupadas', type: 'bar', stack: 't', data: [3, 6, 7, 5, 4, 6, 7, 5, 2], itemStyle: { color: c('--brand'), borderRadius: [0, 0, 4, 4] }, barWidth: '52%' },
      { name: 'Livres', type: 'bar', stack: 't', data: [2, 1, 0, 2, 3, 1, 0, 2, 4], itemStyle: { color: c('--brand-soft'), borderRadius: [4, 4, 0, 0] } },
    ],
  }), []);

  return (
    <>
      <CabecalhoPagina trilha="Sistema" titulo="Sistema de design"
        descricao="Cores, status e componentes do app novo. Os dados abaixo são fictícios."
        acoes={<>
          <Button variant="secondary" onClick={() => setTema(escuroAtivo ? 'claro' : 'escuro')}>{escuroAtivo ? 'Ver no claro' : 'Ver no escuro'}</Button>
          <Button variant="secondary" onClick={() => setDensidade(densidade === 'compacta' ? 'confortavel' : 'compacta')}>
            {densidade === 'compacta' ? 'Modo confortável' : 'Modo compacto'}
          </Button>
        </>} />

      <section aria-labelledby="t-num" className="mb-8">
        <h2 id="t-num" className="mb-3 text-sm font-semibold uppercase tracking-[0.12em] text-ink-3">Números do dia</h2>
        <div className="grid gap-gap sm:grid-cols-2 xl:grid-cols-4">
          <CardNumero rotulo="Agendados hoje" valor={128} tom="confirmado" icone={<CalendarCheck />} detalhe="94 confirmados" />
          <CardNumero rotulo="Vagas livres" valor={37} tom="livre" icone={<CircleDashed />} detalhe="em 12 agendas" />
          <CardNumero rotulo="Em atendimento" valor={9} tom="atendimento" icone={<Stethoscope />} detalhe="agora" />
          <CardNumero rotulo="Faltas" valor={4} tom="falta" icone={<UserX />} detalhe="3% do dia" />
        </div>
        <Card className="mt-gap">
          <CardHeader><div><CardTitle>Ocupação por hora</CardTitle><CardDescription>Gráfico leve, segue o tema</CardDescription></div></CardHeader>
          <CardContent><Grafico className="h-56" opcoes={opcoes} resumo="Ocupação por hora: pico às 9h e às 14h." /></CardContent>
        </Card>
      </section>

      <section aria-labelledby="t-status" className="mb-8">
        <h2 id="t-status" className="mb-3 text-sm font-semibold uppercase tracking-[0.12em] text-ink-3">Status (cor fixa, sempre com ícone)</h2>
        <div className="flex flex-wrap gap-2">{SITUACOES.map((s) => <StatusBadge key={s} status={s} />)}</div>
      </section>

      <div className="grid gap-gap lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Botões</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button>Agendar</Button>
            <Button variant="secondary">Cancelar</Button>
            <Button variant="soft">Ver agenda do dia</Button>
            <Button variant="ghost">Limpar filtros</Button>
            <Button variant="danger">Cancelar agendamento</Button>
            <Button carregando>Salvando</Button>
            <Button variant="link">Histórico</Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Formulário</CardTitle></CardHeader>
          <CardContent className="grid gap-gap sm:grid-cols-2">
            <Field rotulo="Paciente" dica="CPF, nome ou telefone">{(p) => <Input {...p} placeholder="Buscar paciente" />}</Field>
            <Field rotulo="Especialidade" obrigatorio>{(p) => <Select {...p}><option>Oncologia clínica</option><option>Hematologia</option></Select>}</Field>
            <Field rotulo="Observações" className="sm:col-span-2">{(p) => <Textarea {...p} rows={2} />}</Field>
            <Field rotulo="Com erro" erro="Informe a justificativa">{(p) => <Input {...p} />}</Field>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Janela, aviso e carregamento</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setModal(true)}>Abrir janela</Button>
              <Button variant="secondary" onClick={() => avisar('Agendamento salvo', { texto: 'Protocolo AG-0000 (exemplo)' })}>Aviso de sucesso</Button>
              <Button variant="secondary" onClick={() => avisar('Não foi possível salvar', { tipo: 'erro', texto: 'Horário acabou de ser ocupado' })}>Aviso de erro</Button>
            </div>
            <div className="space-y-2"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-5 w-1/2" /><Skeleton className="h-16" /></div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Abas e etiquetas</CardTitle></CardHeader>
          <CardContent>
            <Tabs defaultValue="avisos">
              <TabsList><TabsTrigger value="avisos">Avisos <Badge tom="aguardando">2</Badge></TabsTrigger><TabsTrigger value="feriados">Feriados</TabsTrigger></TabsList>
              <TabsContent value="avisos" className="text-sm text-ink-2">Cobertura, preparo e regras da agenda aparecem aqui.</TabsContent>
              <TabsContent value="feriados" className="text-sm text-ink-2">Feriados do mês.</TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>

      <section aria-labelledby="t-tab" className="mt-8">
        <h2 id="t-tab" className="mb-3 text-sm font-semibold uppercase tracking-[0.12em] text-ink-3">Tabela (ordenar no título, filtro TODOS)</h2>
        <DataTable rotulo="Agenda de exemplo" colunas={COLUNAS} dados={LINHAS} aoClicarLinha={() => avisar('Linha escolhida', { tipo: 'info' })} />
      </section>

      <section aria-labelledby="t-cor" className="mt-8">
        <h2 id="t-cor" className="mb-3 text-sm font-semibold uppercase tracking-[0.12em] text-ink-3">Cores (tokens OKLCH)</h2>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-11">
          {TOKENS.map((t) => (
            <div key={t} className="overflow-hidden rounded-md border border-line bg-surface text-xs">
              <div className="h-12" style={{ background: `var(${t})` }} />
              <p className="truncate px-2 py-1.5 font-mono text-[0.6875rem] text-ink-3">{t}</p>
            </div>
          ))}
        </div>
      </section>

      <Modal aberto={modal} aoMudar={setModal} titulo="Agendar consulta" descricao="Exemplo de janela: o foco fica aqui dentro e Esc fecha."
        rodape={<><Button variant="secondary" onClick={() => setModal(false)}>Voltar</Button><Button onClick={() => { setModal(false); avisar('Agendado'); }}>Agendar</Button></>}>
        <Field rotulo="Tipo de consulta">{(p) => <Select {...p}><option>Primeira consulta</option><option>Retorno</option></Select>}</Field>
      </Modal>
    </>
  );
}
