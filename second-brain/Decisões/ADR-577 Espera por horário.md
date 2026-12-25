---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-577: Espera por horário

## Contexto
Faltava saber em que dia e hora reforçar a recepção.

## Decisão
- `GET /reports/wait-by-hour?de=&ate=` (admin, até 184 dias): espera média da chegada à primeira chamada por dia da semana e hora da chegada, com a pior combinação; mapa de calor na tela.

## Consequências
- Hora no fuso do hospital.
