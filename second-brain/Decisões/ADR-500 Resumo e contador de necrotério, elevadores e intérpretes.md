---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, apoio, resumo]
---
# ADR-500: Resumo e contador de necrotério, elevadores e intérpretes

Parte da leva 16 de melhorias (ADR-491 a ADR-500): necrotério, elevadores e intérpretes. Nada pago nem externo (ADR-006). Migration 241.

## Contexto
A recepção precisa ver de relance o que exige ação.

## Decisão
- **Rota:** `GET /building-care/summary`: pessoas presas, elevadores operando, parados e interditados, preventivas vencidas, corpos guardados e há mais de 24 h, intérpretes hoje e sem confirmação.
- **Contador no menu:** pessoas presas + elevadores parados + corpos há mais de 24 h + intérpretes sem confirmação, a cada 15 minutos.
- **Tela:** "Necrotério, elevadores e intérpretes" (`data-tab="apoiogeral"`) em Apoio › Serviços internos.
- **Busca geral:** três ações (elevador, necrotério, intérprete).

## Consequências
- Só contagens.
