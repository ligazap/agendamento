import type { FormEvent } from 'react';
import { Eraser, Search } from 'lucide-react';
import type { Catalogo, FiltrosBusca, TipoAtendimento } from '@/api/agendamento';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/field';

export type Filtros = Required<Pick<FiltrosBusca, 'tipo'>> & Omit<FiltrosBusca, 'tipo'> & { aceita_particular: boolean };
export const FILTROS_INICIAIS: Filtros = { tipo: 'consulta', periodo: 'qualquer', aceita_particular: false };

const TIPOS: [TipoAtendimento, string][] = [['consulta', 'Consulta'], ['exame', 'Exame'], ['cirurgia', 'Cirurgia'], ['medicacao', 'Medicação / Infusão']];

/** Listas que dependem uma da outra, como no front atual: tipo e especialidade filtram procedimentos e prestadores. */
export function listas(c: Catalogo | undefined, f: Filtros) {
  if (!c) return { procedimentos: [], protocolos: [], profissionais: [], planos: [] };
  const procedimentos = c.procedimentos.filter((p) => p.tipo === f.tipo && (!f.especialidade || p.especialidade === f.especialidade));
  const proc = c.procedimentos.find((p) => p.id === f.procedimento_id);
  const codigos = proc ? [proc.codigo] : c.procedimentos.filter((p) => p.tipo === 'medicacao' && (!f.especialidade || p.especialidade === f.especialidade)).map((p) => p.codigo);
  const protocolos = c.protocolos_terapeuticos.filter((x) => codigos.includes(x.procedimento));
  const profissionais = c.profissionais.filter((p) => !f.especialidade || p.especialidade === f.especialidade);
  const planos = c.convenios.find((x) => x.id === f.convenio_id)?.planos ?? [];
  return { procedimentos, protocolos, profissionais, planos };
}

/** Ao mudar um filtro, apaga os que deixaram de valer (procedimento de outra especialidade, plano de outro convênio…). */
export function ajustar(c: Catalogo | undefined, f: Filtros): Filtros {
  const l = listas(c, f);
  const n = { ...f };
  if (n.procedimento_id && !l.procedimentos.some((p) => p.id === n.procedimento_id)) n.procedimento_id = undefined;
  if (n.profissional_id && !l.profissionais.some((p) => p.id === n.profissional_id)) n.profissional_id = undefined;
  if (n.plano_id && !l.planos.some((p) => p.id === n.plano_id)) n.plano_id = undefined;
  const l2 = listas(c, n);
  if (n.tipo !== 'medicacao') n.protocolo = undefined;
  else if (n.protocolo && !l2.protocolos.some((p) => p.codigo === n.protocolo)) n.protocolo = undefined;
  return n;
}

export const buscaValida = (f: Filtros) => !!(f.especialidade || f.procedimento_id || (f.tipo === 'medicacao' && f.protocolo));

export function FiltrosAgendamento({ catalogo, filtros, aoMudar, aoBuscar, aoLimpar, buscando }: {
  catalogo: Catalogo | undefined; filtros: Filtros; aoMudar: (f: Filtros) => void; aoBuscar: () => void; aoLimpar: () => void; buscando: boolean;
}) {
  const l = listas(catalogo, filtros);
  const set = <K extends keyof Filtros>(k: K, v: Filtros[K]) => aoMudar(ajustar(catalogo, { ...filtros, [k]: v === '' ? undefined : v }));
  const enviar = (ev: FormEvent) => { ev.preventDefault(); aoBuscar(); };

  return (
    <form onSubmit={enviar} className="grid gap-4" aria-label="Filtros da busca de horários">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Field rotulo="Tipo">{(p) => (
          <Select {...p} value={filtros.tipo} onChange={(e) => set('tipo', e.target.value as TipoAtendimento)}>
            {TIPOS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
          </Select>
        )}</Field>
        <Field rotulo="Especialidade" obrigatorio className="lg:col-span-2">{(p) => (
          <Select {...p} required={false} value={filtros.especialidade ?? ''} onChange={(e) => set('especialidade', e.target.value)}>
            <option value="">Selecione a especialidade</option>
            {(catalogo?.especialidades ?? []).map((e) => <option key={e.codigo} value={e.codigo}>{e.nome}</option>)}
          </Select>
        )}</Field>
        <Field rotulo="Procedimento" className="lg:col-span-3">{(p) => (
          <Select {...p} value={filtros.procedimento_id ?? ''} onChange={(e) => set('procedimento_id', e.target.value)}>
            <option value="">{filtros.especialidade ? 'Todos da especialidade' : 'Selecione o procedimento'}</option>
            {l.procedimentos.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </Select>
        )}</Field>
        {filtros.tipo === 'medicacao' ? (
          <Field rotulo="Protocolo terapêutico" className="lg:col-span-3">{(p) => (
            <Select {...p} value={filtros.protocolo ?? ''} onChange={(e) => set('protocolo', e.target.value)}>
              <option value="">Selecione o protocolo</option>
              {l.protocolos.map((x) => <option key={x.codigo} value={x.codigo}>{x.codigo} · {x.nome} ({x.duracao_minutos} min)</option>)}
            </Select>
          )}</Field>
        ) : null}
        <Field rotulo="Prestador" className="lg:col-span-2">{(p) => (
          <Select {...p} value={filtros.profissional_id ?? ''} onChange={(e) => set('profissional_id', e.target.value)}>
            <option value="">Todos os prestadores</option>
            {l.profissionais.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </Select>
        )}</Field>
        <Field rotulo="Período">{(p) => (
          <Select {...p} value={filtros.periodo ?? 'qualquer'} onChange={(e) => set('periodo', e.target.value as Filtros['periodo'])}>
            <option value="qualquer">Qualquer</option><option value="manha">Manhã</option><option value="tarde">Tarde</option>
          </Select>
        )}</Field>
        <Field rotulo="Convênio" className="lg:col-span-2">{(p) => (
          <Select {...p} value={filtros.convenio_id ?? ''} onChange={(e) => set('convenio_id', e.target.value)}>
            <option value="">Do cadastro do paciente</option>
            {(catalogo?.convenios ?? []).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </Select>
        )}</Field>
        <Field rotulo="Plano">{(p) => (
          <Select {...p} value={filtros.plano_id ?? ''} onChange={(e) => set('plano_id', e.target.value)} disabled={!l.planos.length}>
            <option value="">—</option>
            {l.planos.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </Select>
        )}</Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-h-control cursor-pointer items-center gap-2 text-sm text-ink-2">
          <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={filtros.aceita_particular}
            onChange={(e) => aoMudar({ ...filtros, aceita_particular: e.target.checked })} />
          Aceita particular se não houver cobertura
        </label>
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="ghost" onClick={aoLimpar}><Eraser aria-hidden />Limpar filtros</Button>
          <Button type="submit" carregando={buscando}><Search aria-hidden />Buscar</Button>
        </div>
      </div>
    </form>
  );
}
