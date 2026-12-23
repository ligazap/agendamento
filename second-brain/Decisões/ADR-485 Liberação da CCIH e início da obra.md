---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, obras]
---
# ADR-485: Liberação da CCIH e início da obra

Parte da leva 15 de melhorias (ADR-481 a ADR-490): prestadores terceirizados, obras com avaliação de risco de infecção (ICRA) e capelania. Nada pago nem externo (ADR-006). Migration 240.

## Contexto
Nas classes III e IV a CCIH precisa conferir as barreiras antes de a obra começar.

## Decisão
- **Regras:** obra III/IV nasce `planejada`; só o admin (CCIH) libera, com observação; iniciar antes é `AGUARDA_CCIH`; obra de empresa com contrato vencido não começa.
- **Encerramento:** concluir (obra começada) ou cancelar (obra que não começou), sempre com observação.

## Consequências
- Quem liberou e quando ficam na obra e na auditoria.
