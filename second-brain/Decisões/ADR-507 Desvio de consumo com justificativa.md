---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, utilidades, apoio]
---
# ADR-507: Desvio de consumo com justificativa

Parte da leva 17 (ADR-503 a ADR-512): chaves restritas, utilidades e cessação do tabagismo. Nada pago nem externo (ADR-006).

## Contexto
Um vazamento dobra o consumo e ninguém percebe até a conta.

## Decisão
- **Base:** média diária das leituras dos 90 dias anteriores, com pelo menos 3 leituras.
- **Desvio:** consumo diário mais de 30% acima da média.
- **Justificativa:** obrigatória para tirar o desvio da lista (`POST /utilities/readings/:id/justify`).

## Consequências
- **Limite:** 30% fixo no serviço; se cada hospital precisar de outro, vira configuração.
- **Migration:** 243.
