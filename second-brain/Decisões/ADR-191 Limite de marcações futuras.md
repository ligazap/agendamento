---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, bot, portal, recepcao]
---
# ADR-191: Limite de marcações futuras

## Contexto
Pelo bot e pelo portal, um paciente podia guardar muitos horários futuros "por garantia" e faltar em parte deles, tirando vagas de outros.

## Decisão
- **Limite por paciente** de agendamentos futuros (agendados ou confirmados): no total, por tipo (consulta, exame, cirurgia, infusão) ou por especialidade, de 1 a 30. Valem todas as regras ativas que alcançam o novo agendamento. Uma ativa por escopo; só é desativada.
- **Bot e portal:** o bloqueio `LIMITE_MARCACOES_FUTURAS` já aparece na busca (sem horários) e o agendamento recebe 422.
- **Equipe:** marca com o aviso "Limite de marcações" no financeiro do agendamento.
- Remarcação (o próprio agendamento), séries e jornadas não contam.

## Consequências
- **Migration 176:** `future_booking_limits`, com RLS, política e gatilho.
- **API:** `GET` e `POST /api/v1/future-booking-limits`, `POST /future-booking-limits/:id/deactivate`.
