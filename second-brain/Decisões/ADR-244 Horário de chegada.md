---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, preparo]
---
# ADR-244: Horário de chegada

## Contexto
O preparo pelo WhatsApp mandava sempre "chegue com 15 minutos de antecedência". Exames como o PET-CT (repouso e glicemia) ou o ultrassom com bexiga cheia pedem chegada bem antes, e o paciente que chega na hora atrasa a sala.

## Decisão
- **Regra por procedimento (admin):** minutos antes (5 a 240) e motivo; uma ativa por procedimento; só desativada.
- **Marcação:** aviso "Chegada: HH:MM (N min antes: motivo)".
- **Preparo do agendamento (bot e equipe):** traz `chegada` (hora e motivo) e a mensagem do WhatsApp inclui "Chegue às HH:MM"; sem regra, segue o aviso padrão de 15 minutos.
- **Painel do dia:** as chegadas em ordem de horário.

## Consequências
- **Migration 206:** `arrival_rules`.
- **API:** `GET/POST /api/v1/arrival-rules` (+`/:id/deactivate`), `GET /api/v1/arrivals?data=`; `GET /api/v1/appointments/:id/preparo` com `chegada`.
- **Aba "Horário de chegada"** (Regras da agenda).
- e2e 98zzzzzzzzz.
