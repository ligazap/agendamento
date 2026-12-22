---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, sadt, medicina-nuclear, qualidade]
---
# ADR-299: QC do ativímetro

## Contexto
O ativímetro mede a atividade de cada dose de radiofármaco. A norma pede testes com periodicidade (constância diária, linearidade, exatidão, geometria).

## Decisão
- **Cadastro (admin):** série única entre os ativos; só desativado.
- **Testes (farmácia, admin):** resultado, desvio (%) e data não futura; reprovado exige observação. Só inserção.
- **Periodicidade:**
  - constância: diária;
  - linearidade: 91 dias;
  - exatidão: 182 dias;
  - geometria: 365 dias.
- **Situação por teste:** em dia, vencido ou reprovado. Apto = todos em dia.
- **Eluição do gerador** (ADR-298) exige a constância do dia.

## Consequências
- **Migration 219:** `dose_calibrators` (trava `regra_so_desativa`), `dose_calibrator_tests` (trava `so_insercao`).
- **API:** `GET/POST /api/v1/dose-calibrators` (+`/:id/deactivate`, `/:id/tests`).
- **Aba "QC do ativímetro"** (SADT). e2e 98zzzzzzzzzzzb.
