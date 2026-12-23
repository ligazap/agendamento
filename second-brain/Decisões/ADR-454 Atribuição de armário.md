---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, facilidades, armarios]
---
# ADR-454: Atribuição de armário

Parte da leva 12 de melhorias (ADR-450 a ADR-459): facilidades da equipe. Nada pago nem externo (ADR-006).

## Contexto
Um armário por pessoa e uma pessoa por armário evitam disputa e acúmulo.

## Decisão
- **Atribuir (admin e recepção):** nome e setor.
- **Regras:** armário ocupado → 409; pessoa que já tem armário → 409 (sem diferença de maiúsculas); armário bloqueado → 409.
- **Garantia no banco:** dois índices únicos parciais.

## Consequências
- **Tabela** `locker_assignments`.
- **Auditoria:** `atribuir_armario`.
