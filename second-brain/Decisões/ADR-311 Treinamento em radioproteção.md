---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, radioprotecao, equipe]
---
# ADR-311: Treinamento em radioproteção

## Contexto
A equipe exposta precisa de treinamento periódico em radioproteção, com registro e validade.

## Decisão
- **Equipe exposta (admin):** nome único entre os ativos e função. Só desligada (desativada).
- **Treinamento (admin):** tema, carga horária e data não futura. Vale 365 dias (o banco confere). Só inserção.
- **Situação pelo último treinamento:**
  - em dia;
  - a vencer (30 dias);
  - vencido (ou nunca treinada).

## Consequências
- **Migration 222:** `radiation_workers` (trava `regra_so_desativa`), `radiation_trainings` (trava `so_insercao`).
- **API:**
  - `GET /api/v1/radiation-trainings`;
  - `POST /api/v1/radiation-workers` (+`/:id/deactivate`, `/:id/trainings`).
- **Aba "Treinamento em radioproteção"** (SADT). e2e 98zzzzzzzzzzzo.
