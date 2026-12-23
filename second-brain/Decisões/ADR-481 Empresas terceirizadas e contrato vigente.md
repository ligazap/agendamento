---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, terceiros]
---
# ADR-481: Empresas terceirizadas e contrato vigente

Parte da leva 15 de melhorias (ADR-481 a ADR-490): prestadores terceirizados, obras com avaliação de risco de infecção (ICRA) e capelania. Nada pago nem externo (ADR-006). Migration 240.

## Contexto
O hospital recebe todos os dias prestadores de limpeza, manutenção, obras e segurança. Sem cadastro, não se sabe qual empresa tem contrato em vigor.

## Decisão
- **Tabela:** `contractor_companies` (razão social, CNPJ, serviço, contrato até).
- **Regras:** só o admin cadastra; CNPJ com dígitos verificadores e único no hospital; contrato não começa vencido; renovação pelo admin (`POST /site-ops/companies/:id/contract`).

## Consequências
- O CNPJ fica só com os dígitos.
- Contrato vencido bloqueia a portaria (ADR-483) e o início de obra da empresa (ADR-485).
