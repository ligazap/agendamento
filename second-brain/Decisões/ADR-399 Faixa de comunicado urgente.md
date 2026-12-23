---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, equipe, urgente]
---
# ADR-399: Faixa de comunicado urgente

Parte da leva 6 de melhorias (ADR-390 a ADR-399): comunicação interna da equipe. Nada pago nem externo (ADR-006).

## Contexto
Um comunicado urgente (ex.: sistema de laboratório fora do ar) precisa ser visto de imediato.

## Decisão
- **Faixa:** enquanto houver comunicado urgente sem ciência, uma faixa vermelha fixa no topo de qualquer tela (`role=alert`) mostra o título e leva ao mural.
- **Some:** quando a pessoa dá ciência.

## Consequências
- **Sem servidor.**
