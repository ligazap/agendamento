---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, topo]
---
# ADR-387: Voltar ao topo

Parte da leva 5 de melhorias de interface (ADR-380 a ADR-389). Nada pago nem externo (ADR-006).

## Contexto
Listas longas (agenda, faturamento, estoque) obrigavam a rolar de volta até os filtros.

## Decisão
- **Botão:** "↑" no canto inferior direito, que aparece depois de rolar a página.
- **Movimento reduzido:** respeita `prefers-reduced-motion`.

## Consequências
- **Sem servidor.**
