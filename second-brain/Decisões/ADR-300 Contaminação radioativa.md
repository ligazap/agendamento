---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, radioprotecao, medicina-nuclear]
---
# ADR-300: Contaminação radioativa

## Contexto
Um derramamento de radiofármaco interdita a área até a descontaminação, e a liberação depende do teste de esfregaço abaixo do limite de contaminação de superfície.

## Decisão
- **Ocorrência (equipe):** local, radionuclídeo, tipo (derramamento, superfície, pessoal) e descrição. A área fica interditada. Só inserção.
- **Descontaminação:** cada tentativa registra a ação e o esfregaço (Bq/cm²).
  - Até 3 Bq/cm² libera a área; acima, segue interditada.
  - Depois de liberada → 409 AREA_LIBERADA.
  - O banco confere a regra e só aceita uma liberação.
- **Painel:** interditadas com as horas e liberadas no período com o tempo até a liberação.

## Consequências
- **Migration 220:** `radiation_spills` e `spill_wipe_tests` (trava `so_insercao`).
- **API:**
  - `GET/POST /api/v1/radiation-spills`;
  - `POST /api/v1/radiation-spills/:id/wipe-tests`.
- **Aba "Contaminação radioativa"** (SADT). e2e 98zzzzzzzzzzzd.
