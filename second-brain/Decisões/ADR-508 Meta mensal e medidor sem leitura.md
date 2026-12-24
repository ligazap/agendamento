---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, utilidades, apoio]
---
# ADR-508: Meta mensal e medidor sem leitura

Parte da leva 17 (ADR-503 a ADR-512): chaves restritas, utilidades e cessação do tabagismo. Nada pago nem externo (ADR-006).

## Contexto
Sem meta não há como saber se o mês vai fechar acima do previsto; medidor esquecido não gera alerta.

## Decisão
- **Meta:** o admin define a meta mensal; a lista mostra o consumo do mês contra ela.
- **Sem leitura:** medidor ativo sem leitura há 35 dias aparece no resumo.

## Consequências
- **Migration:** 243.
