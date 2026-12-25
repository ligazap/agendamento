---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-593: Escala dos guichês

## Contexto
Não havia registro de quem ficava em cada guichê nem alerta de turno descoberto.

## Decisão
- Tabela `reception_desk_shifts`: guichê, dia, turno (manhã, tarde, noite) e pessoa; um por guichê e turno, e a pessoa em um guichê por turno (409).
- `GET /reception-desk-roster?de=&ate=` (equipe, até 31 dias) com a grade e os turnos abaixo do mínimo; `POST` e `/:id/remove` (admin); `PUT /reception-desk-roster/coverage {minimo}`.
- Não se escala dia passado (422).

## Consequências
- A cobertura mínima fica em `reception_desk_settings.min_desks` (padrão 1).
