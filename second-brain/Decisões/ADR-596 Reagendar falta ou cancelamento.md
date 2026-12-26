---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-596: Reagendar falta ou cancelamento

## Contexto
Falta e cancelamento eram finais: para marcar de novo, a recepção fazia um agendamento solto, sem ligação com o original.

## Decisão
- `POST /appointments/:id/rebook {slot_token, motivo}` (recepção e admin) para a falta ou o cancelamento: novo agendamento com `rescheduled_from` = original, convênio, plano e guia do original.
- O original continua falta ou cancelado (histórico e indicadores). Um reagendamento por agendamento (409 JA_REAGENDADO).
- As opções vêm da mesma rota da remarcação (modo "reagendar"). Auditoria `reagendamento_de_falta` ou `reagendamento_de_cancelamento`.

## Consequências
- A política de faltas não barra o reagendamento (como na remarcação).
