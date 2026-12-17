import { useState, type FormEvent } from 'react';
import type { Senha } from '@/api/fila';
import { Modal } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { PRIORIDADES } from '@/features/agenda/acoes';
import { MOTIVOS_RECEPCAO } from './acoes';

export type FormularioFila = 'chegada' | 'prioridade' | 'cancelar';

/**
 * Formulários da fila: registrar chegada (protocolo de hoje e prioridade), marcar prioridade numa senha que espera e
 * cancelar uma senha (com motivo). O erro da API aparece dentro da janela, que fica aberta até dar certo.
 */
export function FormularioFilaDialogo({ tipo, senha, carregando, erro, aoFechar, aoEnviar }: {
  tipo: FormularioFila | null;
  senha: Senha | null;
  carregando: boolean;
  erro: string | null;
  aoFechar: () => void;
  aoEnviar: (campos: Record<string, string>) => void;
}) {
  return tipo ? <Conteudo key={`${tipo}-${senha?.id ?? ''}`} tipo={tipo} senha={senha} carregando={carregando} erro={erro} aoFechar={aoFechar} aoEnviar={aoEnviar} /> : null;
}

const TITULO: Record<FormularioFila, string> = { chegada: 'Registrar chegada', prioridade: 'Atendimento prioritário', cancelar: 'Cancelar senha' };

function Conteudo({ tipo, senha, carregando, erro, aoFechar, aoEnviar }: {
  tipo: FormularioFila; senha: Senha | null; carregando: boolean; erro: string | null; aoFechar: () => void; aoEnviar: (c: Record<string, string>) => void;
}) {
  const [c, setC] = useState<Record<string, string>>((): Record<string, string> => (tipo === 'prioridade' ? { prioridade: MOTIVOS_RECEPCAO[0][0] } : {}));
  const muda = (k: string) => (e: { target: { value: string } }) => setC((x) => ({ ...x, [k]: e.target.value }));
  const valido = tipo === 'chegada' ? (c.protocolo ?? '').trim().length >= 3 : tipo === 'cancelar' ? (c.motivo ?? '').trim().length >= 3 : !!c.prioridade;
  const enviar = (ev: FormEvent) => { ev.preventDefault(); if (valido) aoEnviar(Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.trim()]))); };

  const descricao = tipo === 'chegada'
    ? 'Gera a senha do dia para um agendamento de hoje. Idosos (60+ e 80+) entram na prioridade pela data de nascimento do cadastro.'
    : tipo === 'prioridade'
      ? `Senha ${senha?.senha} · ${senha?.paciente.nome}. Lei 10.048/2000: a senha mantém o número e passa à frente de quem não é prioritário.`
      : `Senha ${senha?.senha} · ${senha?.paciente.nome}. A senha sai da fila e da TV.`;

  return (
    <Modal aberto aoMudar={(v) => { if (!v) aoFechar(); }} titulo={TITULO[tipo]} descricao={descricao}
      rodape={<>
        <Button type="button" variant="secondary" onClick={aoFechar}>Voltar</Button>
        <Button type="submit" form="formFila" carregando={carregando} disabled={!valido} variant={tipo === 'cancelar' ? 'danger' : 'primary'}>
          {tipo === 'chegada' ? 'Gerar senha' : tipo === 'prioridade' ? 'Registrar prioridade' : 'Cancelar senha'}
        </Button>
      </>}>
      <form id="formFila" onSubmit={enviar} className="grid gap-4" aria-label={TITULO[tipo]}>
        {tipo === 'chegada' ? <>
          <Field rotulo="Protocolo do agendamento" obrigatorio dica="Está no comprovante e na agenda do dia.">
            {(p) => <Input {...p} value={c.protocolo ?? ''} onChange={muda('protocolo')} autoComplete="off" autoFocus />}
          </Field>
          <Field rotulo="Atendimento prioritário">
            {(p) => (
              <Select {...p} value={c.prioridade ?? ''} onChange={muda('prioridade')}>
                {PRIORIDADES.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </Select>
            )}
          </Field>
        </> : null}
        {tipo === 'prioridade' ? (
          <Field rotulo="Motivo" obrigatorio>
            {(p) => (
              <Select {...p} value={c.prioridade ?? ''} onChange={muda('prioridade')}>
                {MOTIVOS_RECEPCAO.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </Select>
            )}
          </Field>
        ) : null}
        {tipo === 'cancelar' ? (
          <Field rotulo="Motivo" obrigatorio dica="Ao menos 3 letras. Fica na auditoria.">
            {(p) => <Input {...p} value={c.motivo ?? ''} onChange={muda('motivo')} autoComplete="off" autoFocus />}
          </Field>
        ) : null}
        {erro ? <p role="alert" className="text-sm font-medium text-danger">{erro}</p> : null}
      </form>
    </Modal>
  );
}
