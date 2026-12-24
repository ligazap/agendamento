---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, tabagismo, assistencial]
---
# ADR-511: Retornos, monóxido de carbono e abstinência

Parte da leva 17 (ADR-503 a ADR-512): chaves restritas, utilidades e cessação do tabagismo. Nada pago nem externo (ADR-006).

## Contexto
O paciente diz que parou, mas sem conferência e sem prazo não dá para medir o resultado.

## Decisão
- **Retorno:** fumou nos últimos 7 dias (com cigarros por dia) e CO expirado opcional.
- **CO discordante:** "não fumou" com CO acima de 6 ppm não conta como dia sem fumar.
- **Abstinência:** 4 semanas sem fumar (contadas de 7 dias antes do primeiro retorno sem fumar); fumar depois disso é recaída e volta ao tratamento.
- **Desfecho:** "sem fumar" só com abstinência; abandono, transferência e óbito pedem o motivo.

## Consequências
- **Indicadores:** iniciados em 12 meses, encerrados sem fumar e taxa de abstinência.
- **Auditoria:** avaliação, retorno, recaída e encerramento.
- **Migration:** 243.
