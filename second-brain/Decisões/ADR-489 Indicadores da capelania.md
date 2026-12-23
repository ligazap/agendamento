---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, capelania]
---
# ADR-489: Indicadores da capelania

Parte da leva 15 de melhorias (ADR-481 a ADR-490): prestadores terceirizados, obras com avaliação de risco de infecção (ICRA) e capelania. Nada pago nem externo (ADR-006). Migration 240.

## Contexto
A coordenação precisa saber se os prazos estão sendo cumpridos.

## Decisão
- **Rota:** `GET /site-ops/chaplaincy` traz os pedidos abertos (ordem de prazo), os fechados nos últimos 7 dias e os indicadores de 30 dias: atendidos, % no prazo e tempo médio em horas.

## Consequências
- Só contagens; sem dado clínico.
