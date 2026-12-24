---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, utilidades, tabagismo, interface]
---
# ADR-512: Resumos e contadores da leva 17

Parte da leva 17 (ADR-503 a ADR-512): chaves restritas, utilidades e cessação do tabagismo. Nada pago nem externo (ADR-006).

## Contexto
Cada tela nova precisa avisar o que pede atenção sem abrir a tela.

## Decisão
- **Utilidades:** desvios sem justificativa e medidores sem leitura no contador do menu.
- **Tabagismo:** em tratamento, abstinentes e sem retorno há 14 dias.
- **Chaves:** extraviadas entram no resumo da rotina do setor.

## Consequências
- **Plano:** o contador de utilidades só consulta a API no plano Hospitais (`noPlano`).
- **Migration:** 243.
