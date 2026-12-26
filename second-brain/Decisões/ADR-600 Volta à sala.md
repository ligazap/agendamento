---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, fila]
---
# ADR-600: Volta à sala

## Contexto
O paciente atendido que saía para exame ou medicação perdia a vez quando voltava ao consultório.

## Decisão
- `POST /queue/tickets/:id/return {motivo, sala_id?}` (recepção, farmácia e admin), só para a senha em atendimento com o atendimento aberto.
- A senha volta a aguardar (na mesma sala ou em outra) e o "chamar próximo" chama quem voltou antes dos demais.
- Conta as voltas e guarda o motivo; auditoria `volta_a_sala`.

## Consequências
- O agendamento continua em atendimento durante a volta.
