---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-589: Espera estimada na TV

## Contexto
Quem chegava não sabia quanto ia esperar.

## Decisão
- `POST /queue/panels/:id/wait {ativo}` (admin) liga por painel (`call_panels.show_wait`).
- A TV mostra, por sala com gente aguardando, a média da chegada à 1ª chamada das chamadas da última hora (mínimo 2).

## Consequências
- Desligada por padrão.
