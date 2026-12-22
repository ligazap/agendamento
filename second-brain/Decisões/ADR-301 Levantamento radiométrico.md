---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, radioprotecao, areas]
---
# ADR-301: Levantamento radiométrico

## Contexto
O plano de proteção radiológica pede a medição periódica da taxa de dose nos pontos das áreas controladas, supervisionadas e livres, com limites diferentes por classe.

## Decisão
- **Pontos (admin):** nome (único entre os ativos), classe da área e periodicidade (7 a 365 dias). Só desativados.
- **Medição (equipe):** taxa (µSv/h), instrumento e data não futura. Só inserção.
- **Limites (µSv/h):**
  - controlada: 10;
  - supervisionada: 3;
  - livre: 0,5.
  - Acima do limite exige a conduta (422 CONDUTA_OBRIGATORIA); o banco guarda o limite usado.
- **Situação:** em dia, vencido ou acima do limite.

## Consequências
- **Migration 220:** `survey_points` (trava `regra_so_desativa`), `survey_measurements` (trava `so_insercao`).
- **API:**
  - `GET/POST /api/v1/survey-points` (+`/:id/deactivate`, `/:id/measurements`).
- **Aba "Levantamento radiométrico"** (SADT). e2e 98zzzzzzzzzzze.
