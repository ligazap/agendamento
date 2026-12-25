---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-569: Mapa de salas do dia

## Contexto
A recepção perguntava aos corredores quem atendia em qual sala.

## Decisão
- `GET /room-map?dia=`: as grades (schedule_templates) do dia por sala, com profissional, especialidade, tipo, agendados e bloqueios; o turno de agora em destaque.
- `GET /room-map/impressao` gera HTML para imprimir (sem script).

## Consequências
- Calculado das grades, sem tabela nova; encaixe fora da grade não muda o mapa.
