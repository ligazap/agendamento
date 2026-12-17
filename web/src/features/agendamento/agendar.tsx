import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, MapPin, Stethoscope, TriangleExclamationPoint } from 'lucide-react';
import { agendar, DISPENSA_POR_ERRO, type Agendado, type Paciente, type PedidoAgendamento, type Resultado, type Slot } from '@/api/agendamento';
import { ErroApi } from '@/api/cliente';
import { Modal } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { StatusBadge } from '@/components/ui/badge';
import { useAviso } from '@/components/ui/toast';
import { diaBR, diaDaSemana, diaDe, horaDe } from '@/lib/datas';
import type { Filtros } from './filtros';

export interface Marcacao { resultado: Resultado; slot: Slot }

/**
 * Agendar num horário: os mesmos campos e regras do front atual (tipo de consulta, ciclo, guia, dispensas com
 * justificativa) e, se a API recusar por duplicidade ou restrição do paciente, pede a justificativa e tenta de novo.
 */
export function AgendarHorario({ marcacao, paciente, filtros, tz, aoFechar }: {
  marcacao: Marcacao | null; paciente: Paciente | null; filtros: Filtros; tz: string; aoFechar: () => void;
}) {
  const cliente = useQueryClient();
  const avisar = useAviso();
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [dispensas, setDispensas] = useState<Partial<Record<'duplicidade_dispensa' | 'restricao_dispensa', string>>>({});
  const [pedeDispensa, setPedeDispensa] = useState<{ campo: 'duplicidade_dispensa' | 'restricao_dispensa'; mensagem: string } | null>(null);
  const [justificativa, setJustificativa] = useState('');
  const [feito, setFeito] = useState<Agendado | null>(null);

  const mut = useMutation({
    mutationFn: agendar,
    onSuccess: (a) => {
      setFeito(a);
      avisar(`Agendado: ${a.protocolo}`, { tipo: 'ok' });
      void cliente.invalidateQueries({ queryKey: ['disponibilidade'] });
      void cliente.invalidateQueries({ queryKey: ['agenda-dia'] });
      void cliente.invalidateQueries({ queryKey: ['agenda-lista'] });
      if (paciente) void cliente.invalidateQueries({ queryKey: ['historico', paciente.id] });
    },
    onError: (e) => {
      const campo = e instanceof ErroApi && e.codigo ? DISPENSA_POR_ERRO[e.codigo] : undefined;
      if (campo && !dispensas[campo]) { setPedeDispensa({ campo, mensagem: e.message }); setJustificativa(''); }
    },
  });

  const fechar = () => { setCampos({}); setDispensas({}); setPedeDispensa(null); setFeito(null); mut.reset(); aoFechar(); };
  if (!marcacao) return null;
  const { resultado: r, slot } = marcacao;

  const ini = new Date(slot.inicio);
  const precisa = {
    subtipo: r.procedimento.tipo === 'consulta',
    ciclo: r.procedimento.tipo === 'medicacao',
    guia: !!r.cobertura.exige_autorizacao,
    prerequisito: (r.pre_requisitos ?? []).some((x) => !x.atendido && x.regra.modo === 'bloquear'),
    intervalo: (r.intervalos ?? []).some((j) => j.modo === 'bloquear' && ini > new Date(j.evitar_de) && ini < new Date(j.evitar_ate)),
    limite: !!slot.limite_diario,
  };
  const set = (k: string) => (e: { target: { value: string } }) => setCampos((c) => ({ ...c, [k]: e.target.value }));

  const pedido = (extra: typeof dispensas): PedidoAgendamento => ({
    slot_token: slot.slot_token, paciente: { id: paciente!.id }, aceita_particular: filtros.aceita_particular,
    convenio_id: filtros.convenio_id, plano_id: filtros.plano_id,
    subtipo: campos.subtipo || undefined, ciclo: campos.ciclo ? Number(campos.ciclo) : undefined, observacoes: campos.observacoes || undefined,
    guia: campos.guia ? { numero: campos.guia, senha: campos.senha || undefined } : undefined,
    prerequisito_dispensa: campos.prerequisito_dispensa || undefined, intervalo_dispensa: campos.intervalo_dispensa || undefined,
    limite_dispensa: campos.limite_dispensa || undefined, ...extra,
  });
  const enviar = (ev: FormEvent) => { ev.preventDefault(); if (paciente) mut.mutate(pedido(dispensas)); };
  const confirmarDispensa = (ev: FormEvent) => {
    ev.preventDefault();
    if (!pedeDispensa) return;
    const nova = { ...dispensas, [pedeDispensa.campo]: justificativa.trim() };
    setDispensas(nova); setPedeDispensa(null);
    mut.mutate(pedido(nova));
  };

  const dia = diaDe(slot.inicio, tz);
  const resumo = (
    <div className="grid gap-1.5 rounded-md bg-surface-2 p-3 text-sm">
      <p className="flex items-center gap-2 font-semibold text-ink"><CalendarCheck className="size-4 text-brand" aria-hidden />
        <span className="capitalize">{diaDaSemana(dia)}</span>, {diaBR(dia)} às <span className="tabular">{horaDe(slot.inicio, tz)}</span></p>
      <p className="flex items-center gap-2 text-ink-2"><MapPin className="size-4" aria-hidden />{[slot.local.sala, slot.local.poltrona, slot.local.equipamento].filter(Boolean).join(' · ')}</p>
      {slot.profissional ? <p className="flex items-center gap-2 text-ink-2"><Stethoscope className="size-4" aria-hidden />{slot.profissional.nome}</p> : null}
    </div>
  );

  if (feito) {
    return (
      <Modal aberto aoMudar={(v) => !v && fechar()} titulo="Agendamento feito" descricao={feito.procedimento.nome}
        rodape={<Button onClick={fechar}>Fechar</Button>}>
        <div className="grid gap-3 text-sm">
          <p className="flex flex-wrap items-center gap-2"><StatusBadge status={feito.status} /><span className="tabular text-ink-3">Protocolo {feito.protocolo}</span></p>
          <p><b className="text-ink">{feito.paciente.nome}</b>{feito.paciente.prontuario ? <span className="text-ink-3"> · {feito.paciente.prontuario}</span> : null}</p>
          <p className="text-ink-2">{feito.dia_semana ? `${feito.dia_semana}, ` : ''}{feito.inicio_local} · {feito.local.sala}{feito.profissional ? ` · ${feito.profissional.nome}` : ''}</p>
          {feito.financeiro ? <p className="text-ink-2">{[feito.financeiro.convenio, feito.financeiro.plano].filter(Boolean).join(' · ')}</p> : null}
          {(feito.financeiro?.avisos ?? []).map((t) => <p key={t} className="rounded-md bg-[var(--st-aguardando-bg)] px-3 py-2 text-ink">{t}</p>)}
          {feito.mensagem_whatsapp ? (
            <details className="rounded-md border border-line p-3"><summary className="cursor-pointer font-medium text-ink">Mensagem enviada ao paciente (WhatsApp)</summary>
              <pre className="mt-2 whitespace-pre-wrap font-sans text-ink-2">{feito.mensagem_whatsapp}</pre></details>
          ) : null}
        </div>
      </Modal>
    );
  }

  if (pedeDispensa) {
    return (
      <Modal aberto aoMudar={(v) => !v && setPedeDispensa(null)} titulo="Marcar mesmo assim?" largura="sm"
        rodape={<><Button variant="ghost" onClick={() => setPedeDispensa(null)}>Voltar</Button><Button type="submit" form="form-dispensa" disabled={justificativa.trim().length < 3}>Marcar com justificativa</Button></>}>
        <form id="form-dispensa" onSubmit={confirmarDispensa} className="grid gap-3">
          <p role="alert" className="flex gap-2 rounded-md bg-[var(--st-aguardando-bg)] px-3 py-2 text-sm text-ink">
            <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0 text-[var(--st-aguardando)]" aria-hidden />{pedeDispensa.mensagem}</p>
          <Field rotulo="Justificativa" obrigatorio>{(p) => <Textarea {...p} rows={3} value={justificativa} onChange={(e) => setJustificativa(e.target.value)} autoFocus />}</Field>
        </form>
      </Modal>
    );
  }

  const erro = mut.error;

  return (
    <Modal aberto aoMudar={(v) => !v && fechar()} titulo={`Agendar ${r.procedimento.nome}`} descricao={paciente ? paciente.nome : undefined}
      rodape={<><Button variant="ghost" onClick={fechar}>Cancelar</Button><Button type="submit" form="form-agendar" carregando={mut.isPending} disabled={!paciente}>Agendar</Button></>}>
      <form id="form-agendar" onSubmit={enviar} className="grid gap-4">
        {resumo}
        {!paciente ? <p role="alert" className="rounded-md bg-[var(--st-urgente-bg)] px-3 py-2 text-sm text-[var(--st-urgente)]">Selecione o paciente (busque por nome, CPF ou telefone) antes de agendar.</p> : null}
        {erro ? <p role="alert" className="rounded-md bg-[var(--st-urgente-bg)] px-3 py-2 text-sm text-[var(--st-urgente)]">{erro instanceof ErroApi && erro.codigo ? `${erro.codigo}: ` : ''}{erro.message}</p> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {precisa.subtipo ? (
            <Field rotulo="Tipo de consulta">{(p) => (
              <Select {...p} value={campos.subtipo ?? ''} onChange={set('subtipo')}>
                <option value="">Padrão do procedimento</option><option value="primeira_consulta">Primeira consulta</option>
                <option value="retorno">Retorno</option><option value="parecer">Parecer</option>
              </Select>
            )}</Field>
          ) : null}
          {precisa.ciclo ? <Field rotulo="Ciclo">{(p) => <Input {...p} type="number" min={1} inputMode="numeric" value={campos.ciclo ?? '1'} onChange={set('ciclo')} />}</Field> : null}
          {precisa.guia ? (
            <>
              <Field rotulo="Nº da guia" dica="Opcional">{(p) => <Input {...p} value={campos.guia ?? ''} onChange={set('guia')} />}</Field>
              <Field rotulo="Senha de autorização" dica="Se já liberada">{(p) => <Input {...p} value={campos.senha ?? ''} onChange={set('senha')} autoComplete="off" />}</Field>
            </>
          ) : null}
        </div>
        {precisa.prerequisito ? <Field rotulo="Dispensa do pré-requisito (justificativa)" obrigatorio>{(p) => <Textarea {...p} rows={2} value={campos.prerequisito_dispensa ?? ''} onChange={set('prerequisito_dispensa')} />}</Field> : null}
        {precisa.intervalo ? <Field rotulo="Dispensa do intervalo mínimo (justificativa)" obrigatorio>{(p) => <Textarea {...p} rows={2} value={campos.intervalo_dispensa ?? ''} onChange={set('intervalo_dispensa')} />}</Field> : null}
        {slot.limite_diario ? (
          <Field rotulo={`Acima do limite diário (${slot.limite_diario.usados}/${slot.limite_diario.maximo}, ${slot.limite_diario.turno_nome.toLowerCase()}): justificativa`} obrigatorio>
            {(p) => <Textarea {...p} rows={2} value={campos.limite_dispensa ?? ''} onChange={set('limite_dispensa')} />}
          </Field>
        ) : null}
        <Field rotulo="Observações">{(p) => <Input {...p} value={campos.observacoes ?? ''} onChange={set('observacoes')} />}</Field>
      </form>
    </Modal>
  );
}
