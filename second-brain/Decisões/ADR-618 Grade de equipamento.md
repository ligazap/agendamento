---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-618: Grade de equipamento

## Contexto
Exames sem médico (tomógrafo, ultrassom) tinham grade só pelo seed.

## Decisão
- O assistente aceita `equipamento_id` no lugar do médico: só exame, sala do próprio equipamento, sobreposição por equipamento ou sala. Lista, edição, encerramento e histórico por equipamento.
- Só o admin altera a grade de equipamento (403 `SO_ADMIN`).

## Consequências
- A ocupação (ADR-614) e a cópia de grade continuam por médico.
