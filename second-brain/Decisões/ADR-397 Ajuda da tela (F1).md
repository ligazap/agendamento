---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, equipe, ajuda]
---
# ADR-397: Ajuda da tela (F1)

Parte da leva 6 de melhorias (ADR-390 a ADR-399): comunicação interna da equipe. Nada pago nem externo (ADR-006).

## Contexto
Muitas telas têm regras específicas e a explicação só aparecia no topo.

## Decisão
- **F1 (ou a busca geral):** abre uma janela com a explicação da tela aberta, os campos que ela tem e os atalhos principais, com o caminho para relatar um problema.

## Consequências
- **Sem servidor:** reaproveita o texto `p.muted.small` de cada tela.
