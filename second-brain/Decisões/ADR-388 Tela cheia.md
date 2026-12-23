---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, telacheia]
---
# ADR-388: Tela cheia

Parte da leva 5 de melhorias de interface (ADR-380 a ADR-389). Nada pago nem externo (ADR-006).

## Contexto
Em postos de enfermagem e no balcão, a barra do navegador ocupava espaço.

## Decisão
- **Tela cheia:** item do menu Minha conta e da busca geral, pela API de tela cheia do navegador; Esc sai.

## Consequências
- **Combinação:** funciona com o modo foco (ADR-376) e o modo painel (ADR-362).
