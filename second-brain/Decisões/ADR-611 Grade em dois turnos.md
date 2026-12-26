---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-611: Grade em dois turnos

## Contexto
O assistente de grade (ADR-605) abria uma faixa por dia; manhã e tarde com pausa exigiam duas aberturas.

## Decisão
- `turnos` (até 3, sem sobreposição) no lugar do par início/fim: um bloco por dia e turno, no mesmo grupo. A prévia mostra os horários sem a pausa.
- Na tela, o campo "Pausa" vira os dois turnos.

## Consequências
- O par início/fim continua aceito (um turno).
