---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, facilidades, armarios]
---
# ADR-453: Cadastro de armários dos vestiários

Parte da leva 12 de melhorias (ADR-450 a ADR-459): facilidades da equipe. Nada pago nem externo (ADR-006).

## Contexto
Armários eram controlados em caderno, com chaves perdidas e armários "fantasmas".

## Decisão
- **Cadastro (admin):** código único e local.
- **Situação:** livre, ocupado ou bloqueado.
- **Filtros e busca:** por situação, código, local ou pessoa; contagem de livres.

## Consequências
- **Tabela** `lockers`.
- **Auditoria:** `criar_armario`.
