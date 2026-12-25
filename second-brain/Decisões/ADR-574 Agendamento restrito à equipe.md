---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-574: Agendamento restrito à equipe

## Contexto
Alguns pacientes precisam agendar só com a equipe (casos combinados, condutas especiais).

## Decisão
- `patients_data.booking_restricted` com motivo (5 a 300), quem e quando; `POST /patients/:id/booking-restriction` (recepção e admin), auditado.
- Bot e portal (ctx.isBot) recebem 422 AGENDAMENTO_RESTRITO ao marcar ou remarcar; a mensagem não traz o motivo. A equipe agenda normalmente.
- A ficha mostra o alerta "Agendamento só pela equipe".

## Consequências
- A busca de horários do bot continua aberta; a recusa vem na marcação.
