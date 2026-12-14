---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, remarcacao, bloqueio, ausencia]
---
# ADR-142: Remarcação em lote

## Contexto
O bloqueio de agenda (feriados, manutenção, ausência) já lista os agendamentos afetados, mas a remarcação era feita um por um. A ausência de um médico (licença, congresso) também exigia ligar para cada paciente e procurar um horário sem conflito com os outros remarcados.

## Decisão
- **Origem do lote:**
  - bloqueios de agenda (os agendamentos afetados);
  - ausência de um profissional num período;
  - lista manual de agendamentos.
- **Proposta:**
  - um novo horário para cada agendamento, a partir de uma data: por padrão, o dia seguinte à ausência, ou hoje;
  - pela busca de horários da agenda, em até 30 dias, com o mesmo profissional por padrão;
  - os horários propostos não se sobrepõem no mesmo paciente, profissional, sala e poltrona ou equipamento.
  - A cirurgia e o que não tiver vaga ficam "sem horário", para a recepção resolver.
  - Um agendamento só pode estar em um lote aberto.
- **Confirmação:**
  - a recepção desmarca o que não quiser (fica "ignorado") e confirma;
  - cada item é remarcado pela rotina da agenda, que avisa o paciente;
  - uma falha (vaga ocupada nesse meio-tempo) não derruba o lote: o item fica "falhou", com o erro.
- **Lote:** proposto, concluído ou cancelado.

## Consequências
- **Migration 130:** `reschedule_batches` e `reschedule_batch_items`. Os gatilhos só deixam alterar o lote proposto. RLS e política.
- **API:**
  - `GET /api/v1/reschedule-batches` e `/reschedule-batches/:id`;
  - `POST /reschedule-batches`, `/reschedule-batches/:id/confirm` e `/reschedule-batches/:id/cancel`.
- **Aba "Remarcação em lote"** (prefixo `rl`).
- **e2e 98zzzi.**
