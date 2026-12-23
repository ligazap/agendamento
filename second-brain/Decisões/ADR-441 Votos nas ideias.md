---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, engajamento, ideias]
---
# ADR-441: Votos nas ideias

Parte da leva 11 de melhorias (ADR-440 a ADR-449): engajamento da equipe. Nada pago nem externo (ADR-006).

## Contexto
Os votos mostram o que a equipe considera prioridade.

## Decisão
- **Regras:** um voto por pessoa e por ideia, garantido no banco (`staff_idea_votes` único). Não se vota na própria ideia (409). Depois de avaliada, a ideia não recebe votos.

## Consequências
- **Voto não auditado:** fica registrado na própria tabela.
