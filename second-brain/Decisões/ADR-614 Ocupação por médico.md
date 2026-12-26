---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-614: Ocupação por médico

## Contexto
Não havia como ver, por médico, se a grade estava lotada ou sobrando, para abrir ou reduzir horários.

## Decisão
- `GET /schedule-grid/occupancy?semanas=1..8`: por médico e dia, as vagas que a grade abre (faixa ÷ intervalo, descontando bloqueios de agenda do médico ou da sala) e os marcados; por semana, o total, a situação (lotada ≥ 90%, ociosa < 40%) e a primeira vaga.

## Consequências
- Vai na tela "Grade dos médicos"; o mapa de calor (ADR-380) continua para a visão por hora.
