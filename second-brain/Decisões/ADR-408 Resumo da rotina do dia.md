---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, rotina, resumo]
---
# ADR-408: Resumo da rotina do dia

Parte da leva 7 de melhorias (ADR-400 a ADR-409): rotina administrativa do setor. Nada pago nem externo (ADR-006).

## Contexto
O responsável pelo setor precisava abrir cada lista para saber o que faltava.

## Decisão
- **Rota:** `GET /routine/summary` traz checklists pendentes e com não conformidade hoje, ocorrências abertas e graves, achados guardados e chaves fora e atrasadas.
- **Tela:** etiquetas coloridas no topo da tela.

## Consequências
- **Só contagens.**
