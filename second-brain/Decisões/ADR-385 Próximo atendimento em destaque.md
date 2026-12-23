---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, proximo]
---
# ADR-385: Próximo atendimento em destaque

Parte da leva 5 de melhorias de interface (ADR-380 a ADR-389). Nada pago nem externo (ADR-006).

## Contexto
Na lista do dia era preciso procurar pela hora qual paciente vinha a seguir.

## Decisão
- **Destaque:** na lista da agenda de hoje, o primeiro atendimento ainda não iniciado (a partir de 10 min atrás) ganha fundo, faixa lateral e a etiqueta "próximo".

## Consequências
- **Sem servidor:** muda a cada atualização da agenda.
