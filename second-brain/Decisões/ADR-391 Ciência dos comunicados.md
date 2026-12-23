---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, equipe, ciencia]
---
# ADR-391: Ciência dos comunicados

Parte da leva 6 de melhorias (ADR-390 a ADR-399): comunicação interna da equipe. Nada pago nem externo (ADR-006).

## Contexto
Para comunicados importantes, a administração precisa saber quem já leu.

## Decisão
- **Ciência:** "Estou ciente" (`POST /mural/:id/read`) registra uma vez por pessoa ou chave (`staff_announcement_reads`); repetir não duplica.
- **Quem leu:** o admin vê a lista com nome, papel e hora (`GET /mural/:id/reads`).
- **Público:** comunicado de outro público ou vencido → 404.

## Consequências
- **Auditoria:** `ciencia_comunicado`, só na primeira vez.
