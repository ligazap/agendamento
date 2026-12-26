---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-617: Histórico da grade

## Contexto
Não se via quem tinha alterado a grade de um médico, nem o quê.

## Decisão
- `GET /schedule-grid/history?profissional_id=|equipamento_id=`: os registros da auditoria dos blocos e grupos daquele médico ou equipamento (abertura, dia extra, cópia, alteração, encerramento) e dos vínculos de secretária, com o resumo do que mudou e quem fez.

## Consequências
- Botão "Histórico" na tela da grade, com um médico ou equipamento escolhido.
