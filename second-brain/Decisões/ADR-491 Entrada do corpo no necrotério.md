---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, apoio, necroterio]
---
# ADR-491: Entrada do corpo no necrotério

Parte da leva 16 de melhorias (ADR-491 a ADR-500): necrotério, elevadores e intérpretes. Nada pago nem externo (ADR-006). Migration 241.

## Contexto
Troca de corpos é um evento grave e evitável. O registro de óbito (ADR-172) não cobria a guarda física.

## Decisão
- **Tabela:** `morgue_entries` (código NC-NNNNNN, paciente, óbito, gaveta, testemunha, pertences que acompanham).
- **Regras:** só com óbito ativo registrado (`OBITO_NAO_REGISTRADO`); pulseiras conferidas (o banco também exige); testemunha é outra pessoa; um registro guardado por paciente e por gaveta.

## Consequências
- Recepção ou admin registram.
- O óbito anulado não serve para nova entrada.
