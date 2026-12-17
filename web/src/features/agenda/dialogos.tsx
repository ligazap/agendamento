import { useState, type FormEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MapPin, Stethoscope, TriangleAlert, UserRound } from 'lucide-react';
import { buscarDetalhe, buscarMotivosCancelamento, type ItemAgenda } from '@/api/agenda';
import { Modal } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { andar, cpfFormatado, reais } from '@/lib/datas';
import { PRIORIDADES } from './acoes';

/** Detalhes do agendamento: os mesmos blocos da janela do front atual. */
export function DetalheAgendamento({ id, aoFechar }: { id: string | null; aoFechar: () => void }) {
  const q = useQuery({ queryKey: ['agendamento', id], queryFn: () => buscarDetalhe(id!), enabled: !!id });
  const a = q.data;
  const f = a?.financeiro;
  return (
    <Modal aberto={!!id} aoMudar={(v) => !v && aoFechar()} largura="lg"
      titulo={a ? a.procedimento.nome : 'Agendamento'}
      descricao={a ? `${a.dia_semana}, ${a.inicio_local} · ${a.protocolo}` : undefined}
      rodape={<Button variant="secondary" onClick={aoFechar}>Fechar</Button>}>
      {q.isPending ? <div className="space-y-3"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-20" /></div> : null}
      {q.isError ? <p role="alert" className="text-sm text-danger">{q.error.message}</p> : null}
      {a ? (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap gap-2"><StatusBadge status={a.status} />{f ? <StatusBadge status={f.status} /> : null}</div>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Info icone={<UserRound />} rotulo="Paciente">
              <b>{a.paciente.nome}</b>
              <span className="block text-ink-3">{[a.paciente.prontuario, a.paciente.cpf ? `CPF ${cpfFormatado(a.paciente.cpf)}` : ''].filter(Boolean).join(' · ')}</span>
            </Info>
            <Info icone={<MapPin />} rotulo="Local">
              {a.local.sala}{a.local.andar ? ` · ${andar(a.local.andar)}` : ''}
              {a.local.poltrona ? ` · ${a.local.poltrona}` : ''}{a.local.equipamento ? ` · ${a.local.equipamento}` : ''}
            </Info>
            {a.profissional ? <Info icone={<Stethoscope />} rotulo="Prestador">{a.profissional.nome}{a.especialidade ? <span className="block text-ink-3">{a.especialidade}</span> : null}</Info> : null}
            {a.protocolo_terapeutico ? (
              <Info rotulo="Protocolo">
                <b>{a.protocolo_terapeutico.codigo}</b> {a.protocolo_terapeutico.nome}
                {a.protocolo_terapeutico.ciclo ? ` (ciclo ${a.protocolo_terapeutico.ciclo})` : ''}
              </Info>
            ) : null}
          </dl>
          {f ? (
            <p><b>Financeiro:</b> {f.convenio}{f.plano ? ` · ${f.plano}` : ''} · guia {f.guia || '—'}
              {f.valor_previsto != null ? ` · previsto ${reais(f.valor_previsto)}` : ''}</p>
          ) : null}
          {(f?.avisos ?? []).map((x) => <Alerta key={x}>{x}</Alerta>)}
          {a.acessibilidade ? (
            <p className="rounded-md border border-line bg-surface-2 px-3 py-2">
              <b>Acessibilidade:</b> {a.acessibilidade.necessidades.map((n) => n.nome).join(', ')}
              {a.acessibilidade.observacoes ? ` · ${a.acessibilidade.observacoes}` : ''}
            </p>
          ) : null}
          <div>
            <p className="font-semibold">Estoque</p>
            {a.estoque.reservas.length ? (
              <ul className="mt-1 space-y-1">
                {a.estoque.reservas.map((r, i) => <li key={i} className="flex items-center gap-2">{r.item} × {r.quantidade} <StatusBadge status={r.status} /></li>)}
              </ul>
            ) : <p className="text-ink-3">Sem itens.</p>}
          </div>
          {a.mensagem_whatsapp ? (
            <div>
              <p className="font-semibold">Mensagem enviada ao paciente (WhatsApp)</p>
              <pre className="mt-1 whitespace-pre-wrap rounded-md border border-line bg-surface-2 p-3 font-sans text-[0.8125rem]">{a.mensagem_whatsapp}</pre>
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

function Info({ icone, rotulo, children }: { icone?: ReactNode; rotulo: string; children: ReactNode }) {
  return (
    <div className="flex gap-2.5 rounded-md border border-line px-3 py-2">
      {icone ? <span className="mt-0.5 text-ink-3 [&_svg]:size-4">{icone}</span> : null}
      <div className="min-w-0"><dt className="text-xs font-medium text-ink-3">{rotulo}</dt><dd>{children}</dd></div>
    </div>
  );
}

export function Alerta({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-2 rounded-md border border-[color-mix(in_oklch,var(--st-urgente)_30%,transparent)] bg-[var(--st-urgente-bg)] px-3 py-2 text-[var(--st-urgente)]">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />{children}
    </p>
  );
}

export type Formulario = 'cancelar' | 'chegada' | 'farmacia' | 'guia';

const TITULO: Record<Formulario, string> = {
  cancelar: 'Cancelar agendamento', chegada: 'Registrar chegada', farmacia: 'Validação farmacêutica', guia: 'Autorização da operadora',
};
const DESCRICAO: Record<Formulario, string> = {
  cancelar: 'Libera o horário, estorna o estoque e avisa a fila de espera.',
  chegada: 'Gera a senha do dia. Idosos (60+ e 80+) entram na prioridade pela data de nascimento do cadastro.',
  farmacia: 'O parecer fica registrado na auditoria.',
  guia: 'Registra o resultado da operadora para este atendimento.',
};

/**
 * Formulários das ações que pedem dados (cancelar, chegada, farmácia e guia). Os campos e as regras são os do
 * front atual; `aoEnviar` recebe os campos preenchidos e devolve a promessa da chamada à API.
 */
export function FormularioAcao({ tipo, item, aoFechar, aoEnviar, enviando, erro }: {
  tipo: Formulario | null; item: ItemAgenda | null; aoFechar: () => void;
  aoEnviar: (campos: Record<string, string>) => void; enviando: boolean; erro?: string;
}) {
  const [campos, setCampos] = useState<Record<string, string>>({});
  const motivos = useQuery({ queryKey: ['motivos-cancelamento'], queryFn: buscarMotivosCancelamento, enabled: tipo === 'cancelar', staleTime: 5 * 60_000 });
  const ativos = (motivos.data?.motivos ?? []).filter((m) => m.ativo);
  if (!tipo || !item) return null;
  const set = (k: string) => (e: { target: { value: string } }) => setCampos((c) => ({ ...c, [k]: e.target.value }));
  const fechar = () => { setCampos({}); aoFechar(); };
  const faltaMotivo = tipo === 'cancelar' && !campos.motivo_id && !(campos.motivo ?? '').trim();
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (faltaMotivo) return;
    aoEnviar(Object.fromEntries(Object.entries(campos).filter(([, v]) => v.trim())));
  };
  const idForm = `form-${tipo}`;

  return (
    <Modal aberto aoMudar={(v) => !v && fechar()} titulo={TITULO[tipo]} descricao={DESCRICAO[tipo]}
      rodape={<>
        <Button variant="secondary" onClick={fechar}>Voltar</Button>
        <Button type="submit" form={idForm} variant={tipo === 'cancelar' ? 'danger' : 'primary'} carregando={enviando} disabled={faltaMotivo}>
          {tipo === 'cancelar' ? 'Cancelar agendamento' : tipo === 'chegada' ? 'Gerar senha' : 'Registrar'}
        </Button>
      </>}>
      <form id={idForm} onSubmit={enviar} className="space-y-4" aria-label={TITULO[tipo]}>
        <p className="text-sm text-ink-2"><b>{item.paciente}</b> · {item.procedimento} · {item.protocolo}</p>
        {tipo === 'cancelar' ? <>
          {ativos.length ? (
            <Field rotulo="Motivo">{(p) => (
              <Select {...p} value={campos.motivo_id ?? ''} onChange={set('motivo_id')}>
                <option value="">(escolha)</option>
                {ativos.map((m) => <option key={m.id} value={m.id}>{m.nome} · {m.categoria_nome}</option>)}
              </Select>
            )}</Field>
          ) : null}
          <Field rotulo={ativos.length ? 'Detalhe (opcional)' : 'Motivo'} obrigatorio={!ativos.length}>{(p) => (
            <Textarea {...p} value={campos.motivo ?? ''} onChange={set('motivo')} maxLength={300} />
          )}</Field>
        </> : null}
        {tipo === 'chegada' ? (
          <Field rotulo="Atendimento prioritário">{(p) => (
            <Select {...p} value={campos.prioridade ?? ''} onChange={set('prioridade')}>
              {PRIORIDADES.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
            </Select>
          )}</Field>
        ) : null}
        {tipo === 'farmacia' ? <>
          <Field rotulo="Parecer">{(p) => (
            <Select {...p} value={campos.status ?? 'validado'} onChange={set('status')}>
              <option value="validado">Validado</option><option value="reprovado">Reprovado</option>
            </Select>
          )}</Field>
          <Field rotulo="Observação ou motivo">{(p) => <Textarea {...p} value={campos.motivo ?? ''} onChange={set('motivo')} maxLength={500} />}</Field>
        </> : null}
        {tipo === 'guia' ? <>
          <Field rotulo="Resultado">{(p) => (
            <Select {...p} value={campos.status ?? 'autorizado'} onChange={set('status')}>
              <option value="autorizado">Autorizado</option><option value="negado">Negado</option>
            </Select>
          )}</Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field rotulo="Nº da guia (TISS)">{(p) => <Input {...p} value={campos.numero_guia ?? ''} onChange={set('numero_guia')} />}</Field>
            <Field rotulo="Senha de autorização">{(p) => <Input {...p} value={campos.senha ?? ''} onChange={set('senha')} autoComplete="off" />}</Field>
          </div>
          <Field rotulo="Observação">{(p) => <Input {...p} value={campos.motivo ?? ''} onChange={set('motivo')} />}</Field>
        </> : null}
        {erro ? <p role="alert" className="text-sm font-medium text-danger">{erro}</p> : null}
      </form>
    </Modal>
  );
}
