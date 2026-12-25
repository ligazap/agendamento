---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-584: Faltas por dia e hora

## Contexto
Faltava saber em que dia e hora confirmar mais ou sobreagendar.

## Decisão
- `GET /reports/no-show-by-hour?de=&ate=` (admin, até 366 dias, fim limitado a hoje): taxa de falta (faltou ÷ realizado, falta e em atendimento) por dia da semana e hora marcada, com a pior combinação (mínimo 5 atendimentos); mapa de calor.

## Consequências
- Hora no fuso do hospital.
