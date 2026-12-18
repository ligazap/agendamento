import type { Catalogo, Resultado, Slot } from '@/api/agendamento';

/** Uma agenda = serviço + prestador (ou sala/equipamento, quando não há profissional). */
export interface Agenda {
  k: string; procId: string; profId: string | null; esp: string; prest: string; serv: string; plano: string; naoCoberto: boolean; proxima: string;
}

export const prestadorDe = (s: Slot) => s.profissional?.nome ?? s.local.equipamento ?? s.local.sala;
const planoDe = (r: Resultado, comPacienteOuConvenio: boolean) => {
  const c = r.cobertura;
  if (c.tipo_pagamento !== 'particular') return [c.convenio?.nome, c.plano?.nome].filter(Boolean).join(' · ') || 'Convênio';
  return comPacienteOuConvenio ? 'Particular' : 'Particular (sem paciente)';
};

/** Agrupa os horários da busca em agendas, como o front atual (ADR-221). */
export function agruparAgendas(resultados: Resultado[], catalogo: Catalogo | undefined, comPacienteOuConvenio: boolean): Agenda[] {
  const espDe = (procId: string) => {
    const cod = catalogo?.procedimentos.find((p) => p.id === procId)?.especialidade;
    return catalogo?.especialidades?.find((e) => e.codigo === cod)?.nome ?? '—';
  };
  const mapa = new Map<string, Agenda>();
  for (const r of resultados) for (const s of r.slots) {
    const prest = prestadorDe(s);
    const k = `${r.procedimento.id}|${s.profissional?.id ?? `local:${prest}`}`;
    if (!mapa.has(k)) mapa.set(k, {
      k, procId: r.procedimento.id, profId: s.profissional?.id ?? null, esp: espDe(r.procedimento.id), prest,
      serv: r.procedimento.nome + (r.protocolo ? ` (${r.protocolo.codigo})` : ''), plano: planoDe(r, comPacienteOuConvenio),
      naoCoberto: r.cobertura.tipo_pagamento !== 'particular' && !r.cobertura.coberto, proxima: s.inicio,
    });
  }
  return [...mapa.values()].sort((a, b) => a.esp.localeCompare(b.esp, 'pt-BR') || a.prest.localeCompare(b.prest, 'pt-BR') || a.serv.localeCompare(b.serv, 'pt-BR'));
}
