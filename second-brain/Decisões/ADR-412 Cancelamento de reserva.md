---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, servicos-internos, reservas]
---
# ADR-412: Cancelamento de reserva

Parte da leva 8 de melhorias (ADR-410 a ADR-419): serviços internos entre setores. Nada pago nem externo (ADR-006).

## Contexto
Reserva que não será usada precisa liberar o horário.

## Decisão
- **Cancelar:** quem reservou (ou o admin) cancela (`POST /internal/bookings/:id/cancel`). Outra pessoa → 403; já cancelada ou já terminada → 409.
- **Liberação:** o horário fica livre na hora.

## Consequências
- **Auditoria:** `cancelar_reserva`.
