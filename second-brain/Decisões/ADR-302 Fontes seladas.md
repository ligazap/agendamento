---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, radioprotecao, medicina-nuclear]
---
# ADR-302: Fontes seladas

## Contexto
As fontes de calibração e de referência (Cs-137, Co-57, Ba-133, Ge-68, Na-22) precisam de inventário e de teste de fuga semestral. Uma fonte com fuga sai de uso.

## Decisão
- **Inventário (admin):** código (único entre as ativas), radionuclídeo, série, atividade na data de referência e local. Só desativado.
- **Atividade atual:** calculada pelo decaimento (meia-vida do radionuclídeo).
- **Teste de fuga (farmácia, admin):**
  - até 185 Bq aprovado;
  - acima, reprovado e a fonte é retirada (desativada) na mesma operação.
- **Situação:** em dia, a vencer (30 dias), vencido (mais de 182 dias ou sem teste).

## Consequências
- **Migration 220:** `sealed_sources` (trava `regra_so_desativa`), `sealed_source_leak_tests` (trava `so_insercao`; o banco confere o resultado).
- **API:**
  - `GET/POST /api/v1/sealed-sources` (+`/:id/deactivate`, `/:id/leak-tests`).
- **Aba "Fontes seladas"** (SADT). e2e 98zzzzzzzzzzzf.
