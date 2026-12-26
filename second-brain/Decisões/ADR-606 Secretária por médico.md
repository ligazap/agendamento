---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-606: Secretária por médico

## Contexto
Toda a recepção marca em todas as agendas, mas a grade de um médico costuma ser cuidada por uma secretária.

## Decisão
- Tabela `agenda_delegates` (usuário da recepção × médico, com fim). Só o admin vincula (`POST /agenda-delegates`) e encerra.
- Alterar a grade: admin, ou o usuário da recepção com vínculo ativo; os demais → 403 `SEM_DELEGACAO`. Chave de API da recepção não altera grade.
- A marcação continua aberta a toda a recepção.

## Consequências
- A secretária vê na tela os médicos que cuida; os outros só consultam.
