---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, sadt, medicina-nuclear, radioprotecao]
---
# ADR-295: Rejeito radioativo

## Contexto
O rejeito da medicina nuclear (seringas, frascos, perfurocortantes) fica em decaimento até poder ser descartado como resíduo comum. O descarte exige o tempo de decaimento e a medida abaixo da radiação de fundo.

## Decisão
- **Registro (farmácia, admin):** radionuclídeo (F-18, Tc-99m, Ga-68, I-131, Lu-177), tipo, recipiente, taxa inicial (µSv/h) e armazenamento (até 60 dias atrás).
  - Liberação prevista = armazenamento + 10 meias-vidas.
  - Só inserção.
- **Liberação:**
  - antes da data → 422 DECAIMENTO_INCOMPLETO;
  - medida acima do fundo → 422 ACIMA_DO_FUNDO;
  - informa o destino (comum, infectante, perfurocortante, químico).
- **Painel:** em decaimento com a taxa estimada, prontos para liberar e liberados no período.

## Consequências
- **Migration 218:** `radioactive_waste` e `radioactive_waste_releases` (trava `so_insercao`; o banco também exige medida ≤ fundo).
- **API:**
  - `GET /api/v1/radioactive-waste?dias=`;
  - `POST /api/v1/radioactive-waste`;
  - `POST /api/v1/radioactive-waste/:id/release`.
- **Aba "Rejeito radioativo"** (SADT). e2e 98zzzzzzzzzzy.
