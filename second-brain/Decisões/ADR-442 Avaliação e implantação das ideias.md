---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, engajamento, ideias]
---
# ADR-442: Avaliação e implantação das ideias

Parte da leva 11 de melhorias (ADR-440 a ADR-449): engajamento da equipe. Nada pago nem externo (ADR-006).

## Contexto
Quem propõe precisa saber o que aconteceu com a ideia.

## Decisão
- **Avaliar (admin):** nova → em avaliação → aprovada ou recusada, sempre com parecer. Aprovada → implantada, com o resultado.
- **Ordem:** um salto de etapa (por exemplo, de nova para implantada) → 409.
- **Garantia no banco:** parecer e resultado obrigatórios.

## Consequências
- **Auditoria:** `avaliar_ideia`, com a situação anterior e a nova.
