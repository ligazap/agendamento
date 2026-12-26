---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, portal]
---
# ADR-607: Remarcar pelo portal

## Contexto
No portal o paciente marcava e cancelava, mas para trocar de horário precisava cancelar e marcar de novo (perdendo a vaga) ou ligar.

## Decisão
- Botão "Remarcar" nos próximos agendamentos (consulta ou exame, dentro do prazo de cancelamento). `GET /portal/remarcar/:id` mostra o horário atual e os livres do mesmo atendimento; o POST usa `rescheduleAppointment` (mesmas regras do WhatsApp: prazo, limite de remarcações).
- O anterior vira `reagendado` e o novo fica ligado a ele (`rescheduled_from`).

## Consequências
- HTML sem script e com CSRF, como o resto do portal.
