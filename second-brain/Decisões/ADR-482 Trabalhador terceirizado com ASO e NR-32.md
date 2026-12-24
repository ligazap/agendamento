---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, terceiros]
---
# ADR-482: Trabalhador terceirizado com ASO e NR-32

Parte da leva 15 de melhorias (ADR-481 a ADR-490): prestadores terceirizados, obras com avaliação de risco de infecção (ICRA) e capelania. Nada pago nem externo (ADR-006). Migration 240.

## Contexto
A NR-32 exige que quem trabalha em serviço de saúde tenha capacitação, e o ASO comprova a aptidão. A recepção não tinha onde conferir.

## Decisão
- **Tabela:** `contractor_workers` (empresa, nome, 4 finais do documento, função, ASO até, NR-32 até).
- **Regras:** recepção ou admin cadastram; único por empresa (nome e finais do documento); ASO e NR-32 não começam vencidos; atualização das validades; inativação com motivo, só depois da saída.

## Consequências
- Só os 4 finais do documento (LGPD).
- A lista mostra a situação dos documentos: em dia, a vencer (30 dias) ou vencido.
