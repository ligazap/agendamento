import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  autorizarGuia, cancelar, confirmar, mudarStatus, registrarChegada, validarPrescricao, type ItemAgenda,
} from '@/api/agenda';
import { useAviso } from '@/components/ui/toast';
import type { Acao } from './acoes';
import { DetalheAgendamento, FormularioAcao, type Formulario } from './dialogos';

/**
 * Ações de um agendamento (confirmar, chegada, check-in, falta, cancelar, realizado, farmácia, guia) e as janelas de
 * detalhe e de formulário. Usado na Agenda do dia e na grade do Agendamento, com as mesmas chamadas à API.
 */
export function useAcoesDaAgenda() {
  const cliente = useQueryClient();
  const avisar = useAviso();
  const [detalhe, setDetalhe] = useState<string | null>(null);
  const [form, setForm] = useState<{ tipo: Formulario; item: ItemAgenda } | null>(null);

  const acao = useMutation({
    mutationFn: async ({ acao, item, campos = {} }: { acao: Acao; item: ItemAgenda; campos?: Record<string, string> }): Promise<string> => {
      switch (acao) {
        case 'confirmar': await confirmar(item.id); return 'Presença confirmada';
        case 'checkin': await mudarStatus(item.id, 'em_atendimento'); return 'Check-in feito';
        case 'realizado': await mudarStatus(item.id, 'realizado'); return 'Atendimento marcado como realizado';
        case 'falta': { const r = await mudarStatus(item.id, 'faltou', 'Não compareceu'); return r.taxa?.mensagem ?? 'Falta registrada'; }
        case 'cancelar': {
          const r = await cancelar(item.id, { motivo_id: campos.motivo_id, motivo: campos.motivo });
          return `Cancelado. Itens estornados: ${r.estoque_estornado_itens}; fila notificada: ${r.fila_espera_notificados}${r.taxa ? `. ${r.taxa.mensagem}` : ''}`;
        }
        case 'chegada': { const r = await registrarChegada({ protocolo: item.protocolo, prioridade: campos.prioridade }); return `Senha ${r.senha} · ${r.sala.nome}`; }
        case 'farmacia':
          await validarPrescricao(item.id, { status: (campos.status as 'validado' | 'reprovado') ?? 'validado', motivo: campos.motivo });
          return 'Parecer da farmácia registrado';
        case 'guia':
          await autorizarGuia(item.id, { status: (campos.status as 'autorizado' | 'negado') ?? 'autorizado', numero_guia: campos.numero_guia, senha: campos.senha, motivo: campos.motivo });
          return 'Autorização registrada';
      }
    },
    onSuccess: (msg, v) => {
      avisar(msg, { tipo: 'ok' });
      setForm(null);
      void cliente.invalidateQueries({ queryKey: ['agenda-lista'] });
      void cliente.invalidateQueries({ queryKey: ['agenda-dia'] });
      void cliente.invalidateQueries({ queryKey: ['disponibilidade'] });
      void cliente.invalidateQueries({ queryKey: ['fila'] });
      void cliente.invalidateQueries({ queryKey: ['agendamento', v.item.id] });
    },
    onError: (e, v) => { if (!['cancelar', 'chegada', 'farmacia', 'guia'].includes(v.acao)) avisar(e.message, { tipo: 'erro' }); },
  });

  const executar = (a: Acao, item: ItemAgenda) => {
    acao.reset();
    if (a === 'cancelar' || a === 'chegada' || a === 'farmacia' || a === 'guia') setForm({ tipo: a, item });
    else acao.mutate({ acao: a, item });
  };

  const dialogos = (
    <>
      <DetalheAgendamento id={detalhe} aoFechar={() => setDetalhe(null)} />
      <FormularioAcao tipo={form?.tipo ?? null} item={form?.item ?? null} aoFechar={() => { setForm(null); acao.reset(); }}
        enviando={acao.isPending} erro={acao.isError ? acao.error.message : undefined}
        aoEnviar={(campos) => form && acao.mutate({ acao: form.tipo, item: form.item, campos })} />
    </>
  );
  return { acao, executar, verDetalhe: setDetalhe, dialogos };
}
