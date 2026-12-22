---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, mama, comunicacao]
---
# ADR-289: Densidade mamária

## Contexto
Em mamas densas (BI-RADS c e d) a mamografia é menos sensível. A paciente deve ser informada para discutir um exame complementar com o médico.

## Decisão
- **Densidade:** registrada na mamografia realizada (a, b, c, d); uma por exame; só inserção. Outro exame → 422 NAO_E_MAMOGRAFIA.
- **Aviso:** mama densa (c ou d) pede o aviso ao paciente, com canal e observação; um por exame. Mama não densa → 422 AVISO_DISPENSADO.
- **Painel do período:** distribuição das densidades, percentual de densas e avisos pendentes (com os dias desde o registro).

## Consequências
- **Migration 217:** `breast_density_records` e `breast_density_notices` (trava `so_insercao`).
- **API:** `POST /api/v1/appointments/:id/breast-density`, `POST /api/v1/breast-density/:id/notice`, `GET /api/v1/breast-density?dias=`.
- **Aba "Densidade mamária"** (SADT). e2e 98zzzzzzzzzzu.
