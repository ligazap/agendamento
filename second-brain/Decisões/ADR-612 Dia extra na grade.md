---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-612: Dia extra na grade

## Contexto
Atender num sábado ou feriado pontual só era possível pelo mutirão ou mudando a grade da semana.

## Decisão
- `dia_extra` (data) no lugar dos dias da semana: um bloco com a vigência de um dia só, com prévia e sobreposição. Data no passado → 422.
- A lista mostra a data; copiar a grade de outro médico não leva os dias extras.

## Consequências
- Nenhuma tabela nova: é um bloco de `schedule_templates` com início e fim da vigência iguais.
