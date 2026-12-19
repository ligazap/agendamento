import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, Info, OctagonX } from 'lucide-react';
import type { Resultado } from '@/api/agendamento';
import { cn } from '@/lib/cn';
import { diaBR, quando, reais } from '@/lib/datas';
import { statusDe } from '@/lib/status';

type Nivel = 'erro' | 'alerta' | 'ok' | 'info';
interface Aviso { nivel: Nivel; texto: ReactNode }

const ICONE = { erro: OctagonX, alerta: CircleAlert, ok: CircleCheck, info: Info };
const COR: Record<Nivel, string> = {
  erro: 'border-[var(--st-urgente)]/30 bg-[var(--st-urgente-bg)] text-[var(--st-urgente)]',
  alerta: 'border-[var(--st-aguardando)]/35 bg-[var(--st-aguardando-bg)] text-[var(--st-aguardando)]',
  ok: 'border-[var(--st-confirmado)]/30 bg-[var(--st-confirmado-bg)] text-[var(--st-confirmado)]',
  info: 'border-line bg-surface-2 text-ink-2',
};
const SEMANA = ['', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** As mesmas regras que o front atual mostra na aba Avisos: cobertura, estoque, preparo, intervalos, pré-requisitos… */
export function avisosDe(r: Resultado, tz: string, comPaciente: boolean): Aviso[] {
  const c = r.cobertura;
  const particular = c.tipo_pagamento === 'particular';
  const lista: (Aviso | false | null | undefined | 0 | "")[] = [
    ...r.bloqueios.map((b) => ({ nivel: 'erro' as const, texto: <><b>{b.codigo}</b> · {b.mensagem}</> })),
    {
      nivel: particular ? 'info' : c.coberto ? 'ok' : 'alerta',
      texto: <><b>{particular ? (comPaciente ? 'Particular' : 'Particular (sem paciente)') : [c.convenio?.nome, c.plano?.nome].filter(Boolean).join(' · ')}</b>
        {particular ? '' : c.coberto ? ' · coberto' : ' · NÃO coberto'} · status inicial: {statusDe(c.status_financeiro_inicial).rotulo.toLowerCase()} · previsto {reais(c.valor_previsto)}</>,
    },
    ...c.avisos.map((t) => ({ nivel: 'alerta' as const, texto: t })),
    (r.estoque.status !== 'ok' && r.estoque.status !== 'nao_aplicavel') || r.estoque.alertas.length ? {
      nivel: r.estoque.status === 'insuficiente' ? 'erro' : r.estoque.status === 'alerta' ? 'alerta' : 'ok',
      texto: <>Estoque: {statusDe(r.estoque.status).rotulo.toLowerCase()}{r.estoque.alertas.length ? ` · ${r.estoque.alertas.join(' · ')}` : ''}</>,
    } : null,
    r.validacao_farmaceutica && r.validacao_farmaceutica !== 'nao_aplicavel' && { nivel: 'info', texto: 'Exige validação farmacêutica antes da infusão' },
    r.preparo && { nivel: 'info', texto: <details><summary className="cursor-pointer font-medium">Preparo: {r.preparo.titulo}</summary><pre className="mt-2 whitespace-pre-wrap font-sans text-ink-2">{r.preparo.texto_whatsapp}</pre></details> },
    r.sugestao && { nivel: 'alerta', texto: r.sugestao },
    r.politica_faltas?.bloqueado && { nivel: 'alerta', texto: `Paciente com ${r.politica_faltas.faltas} falta(s) em ${r.politica_faltas.dias} dias: bloqueado para o bot e o portal (a recepção marca normalmente).` },
    ...(r.intervalos ?? []).map((j) => ({
      nivel: (j.modo === 'bloquear' ? 'erro' : 'alerta') as Nivel,
      texto: `Intervalo mínimo: ${j.outro.procedimento} (${j.outro.protocolo}) em ${quando(j.outro.inicio, tz)}: evite de ${quando(j.evitar_de, tz)} a ${quando(j.evitar_ate, tz)} · ${j.motivo}`,
    })),
    ...(r.pre_requisitos ?? []).map((x) => ({
      nivel: (x.atendido ? 'ok' : x.regra.modo === 'bloquear' ? 'erro' : 'alerta') as Nivel,
      texto: `Pré-requisito: ${x.exige.nome} nos ${x.regra.dias} dia(s) anteriores · ${x.atendido && x.por ? `${x.por.protocolo} (${x.por.status})` : x.regra.modo === 'bloquear' ? 'pendente: só com dispensa justificada' : 'pendente'}`,
    })),
    r.janela && {
      nivel: 'info',
      texto: `Janela de agendamento: ${[r.janela.antecedencia_min_horas ? `pelo menos ${r.janela.antecedencia_min_horas} h de antecedência` : '', r.janela.ate ? `até ${diaBR(r.janela.ate)}` : ''].filter(Boolean).join(' · ')}`,
    },
    r.acessibilidade && { nivel: 'info', texto: <><b>Acessibilidade:</b> {r.acessibilidade.necessidades.map((n) => n.nome).join(', ')}{r.acessibilidade.observacoes ? ` · ${r.acessibilidade.observacoes}` : ''}</> },
    ...(r.avisos_agenda ?? []).map((a) => ({ nivel: 'alerta' as const, texto: <>{a.texto}{a.publico ? '' : <span className="text-ink-3"> (interno)</span>}</> })),
    r.retorno && { nivel: 'ok', texto: <>Retorno sem cobrança até <b>{diaBR(r.retorno.sem_cobranca_ate)}</b> (consulta {r.retorno.consulta_de_origem}, prazo de {r.retorno.prazo_dias} dias): agende como <b>Retorno</b>{r.retorno.profissional_id ? ', com o mesmo profissional' : ''}.</> },
    r.preferencias && {
      nivel: 'info',
      texto: `Preferências do paciente primeiro (★): ${r.preferencias.dias_semana.length ? r.preferencias.dias_semana.map((d) => SEMANA[d]).join(', ') : 'qualquer dia'} · ${r.preferencias.turno === 'qualquer' ? 'qualquer turno' : r.preferencias.turno === 'manha' ? 'manhã' : 'tarde'}${r.preferencias.profissional_id ? ' · profissional preferido' : ''}`,
    },
  ];
  return lista.filter(Boolean) as Aviso[];
}

export const contarAlertas = (rs: Resultado[], tz: string, comPaciente: boolean) =>
  rs.flatMap((r) => avisosDe(r, tz, comPaciente)).filter((a) => a.nivel === 'erro' || a.nivel === 'alerta').length;

export function Avisos({ resultados, tz, comPaciente }: { resultados: Resultado[]; tz: string; comPaciente: boolean }) {
  if (!resultados.length) return <p className="text-sm text-ink-3">Cobertura, estoque, preparo e as regras da agenda aparecem aqui depois da busca.</p>;
  return (
    <div className="grid gap-5">
      {resultados.map((r) => (
        <section key={r.procedimento.id + (r.protocolo?.codigo ?? '')} className="grid gap-2">
          <h4 className="font-semibold text-ink">{r.procedimento.nome}{r.protocolo ? ` · ${r.protocolo.codigo}` : ''}</h4>
          <p className="text-xs text-ink-3">Ocupa {r.duracao_minutos} min · {comPaciente ? 'paciente identificado' : 'sem paciente: sem checagem de conflito e carteirinha'}</p>
          <ul className="grid gap-1.5">
            {avisosDe(r, tz, comPaciente).map((a, i) => {
              const I = ICONE[a.nivel];
              return (
                <li key={i} className={cn('flex gap-2 rounded-md border px-3 py-2 text-sm', COR[a.nivel])}>
                  <I className="mt-0.5 size-4 shrink-0" aria-hidden /><div className="min-w-0 text-ink">{a.texto}</div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
