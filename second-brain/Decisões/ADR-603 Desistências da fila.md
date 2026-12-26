---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, fila]
---
# ADR-603: Desistências da fila

## Contexto
Quem ia embora sem atendimento virava "ausente" ou cancelamento genérico, sem motivo nem indicador.

## Decisão
- `POST /queue/tickets/:id/give-up {motivo, obs?}` (recepção e admin): demora, passou mal, outro compromisso, outro serviço, saiu sem avisar ou outro.
- A senha é cancelada com o motivo e o agendamento ativo é cancelado sem taxa (o horário volta e a fila de espera é avisada).
- `GET /queue/give-ups?de=&ate=`: taxa por dia e sala, motivos com a espera média até desistir e a lista.

## Consequências
- A desistência fica marcada na senha (`gave_up`); o cancelamento de senha comum continua como era.
