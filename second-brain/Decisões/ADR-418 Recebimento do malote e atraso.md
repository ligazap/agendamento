---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, servicos-internos, malote]
---
# ADR-418: Recebimento do malote e atraso

Parte da leva 8 de melhorias (ADR-410 a ADR-419): serviços internos entre setores. Nada pago nem externo (ADR-006).

## Contexto
É preciso saber quem recebeu e o que ficou parado.

## Decisão
- **Receber:** registrar com o nome de quem recebeu (`/receive`). Receber de novo → 409.
- **Atraso:** remessa não recebida há mais de 24 h aparece como atrasada.

## Consequências
- **Auditoria:** `receber_malote`.
