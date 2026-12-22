---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, medicina-nuclear, iodoterapia]
---
# ADR-308: Preparo da iodoterapia

## Contexto
A dose de iodo-131 (ADR-265) depende de um preparo: dieta pobre em iodo, TSH elevado e a exclusão de gravidez. Sem ele, o tratamento perde eficácia ou fica contraindicado.

## Decisão
- **Conferência (equipe):** para a data prevista da dose.
  - Dieta pobre em iodo há pelo menos 14 dias.
  - TSH elevado por uma de duas vias:
    - suspensão da levotiroxina há 28 dias ou mais, com TSH ≥ 30 µUI/mL colhido nos 7 dias antes;
    - TSH recombinante.
  - Mulher em idade fértil: beta-hCG negativo colhido nos 3 dias antes. Positivo → 422 BHCG_POSITIVO.
- **Resultado:** incompleto → 422 PREPARO_INCOMPLETO com as pendências. Só o preparo completo é gravado (o banco confere). Um por paciente e data; só inserção.
- **Regra (admin, uma ativa, só desativada):** com ela, a dose de iodo-131 só é registrada com o preparo da mesma data (422 PREPARO_IODOTERAPIA).

## Consequências
- **Migration 222:** `iodine_prep_rules` (trava `regra_so_desativa`), `iodine_therapy_preps` (trava `so_insercao`).
- **Gancho:** em `iodoterapia.registrar`.
- **API:**
  - `GET/POST /api/v1/iodine-therapy-preps`;
  - `POST /api/v1/iodine-prep-rules` (+`/:id/deactivate`).
- **Aba "Preparo da iodoterapia"** (SADT). e2e 98zzzzzzzzzzzl.
