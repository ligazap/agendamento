---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, medicina-nuclear, radiofarmacia]
---
# ADR-304: Pureza radioquímica

## Contexto
O radiofármaco marcado na radiofarmácia (kits de Tc-99m) só pode ser administrado se a pureza radioquímica, medida por cromatografia, atingir o mínimo do kit.

## Decisão
- **Teste (farmácia, admin):** kit, lote, método (ITLC, papel, HPLC) e % de pureza. Um teste por lote; só inserção.
- **Mínimo do kit:**
  - MDP, DTPA, DMSA e pertecnetato: 95%;
  - enxofre coloidal: 92%;
  - MIBI e MAA: 90%;
  - "outro": o mínimo informado (obrigatório).
- **Resultado:** abaixo do mínimo, o lote é reprovado, com o alerta para não usar; um novo teste do mesmo lote → 409 LOTE_TESTADO.
- **Consulta por lote:** liberado, reprovado ou sem teste (sem teste não está liberado).
- **Painel:** testes do período e a taxa de reprovação por kit.

## Consequências
- **Migration 221:** `radiochemical_purity_tests` (trava `so_insercao`; o banco confere o resultado e o lote único).
- **API:**
  - `GET/POST /api/v1/radiochemical-purity`;
  - `GET /api/v1/radiochemical-purity/batch?lote=`.
- **Aba "Pureza radioquímica"** (SADT). e2e 98zzzzzzzzzzzh.
