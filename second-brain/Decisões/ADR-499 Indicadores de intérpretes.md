---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, apoio, interpretes]
---
# ADR-499: Indicadores de intérpretes

Parte da leva 16 de melhorias (ADR-491 a ADR-500): necrotério, elevadores e intérpretes. Nada pago nem externo (ADR-006). Migration 241.

## Contexto
A gestão precisa dimensionar contrato de intérprete e central de vídeo.

## Decisão
- **Rota:** `GET /building-care/interpreters` traz os pendentes (sem intérprete a menos de 2 h em destaque) e os indicadores de 30 dias: realizados, minutos, não realizados e pedidos por idioma.

## Consequências
- Só contagens.
