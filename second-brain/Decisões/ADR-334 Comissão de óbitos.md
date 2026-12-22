---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, qualidade, comissoes, acreditacao]
---
# ADR-334: Comissão de óbitos

## Contexto
A comissão de revisão de óbitos é obrigatória (CFM e acreditação). O registro de óbito (ADR-172) cuida da agenda e do portal, mas não da análise do caso.

## Decisão
- **Revisão (admin), uma por óbito não anulado:** reunião entre o óbito e hoje; classificação evitável, possivelmente evitável ou inevitável; fatores contribuintes da lista; conclusão; recomendações obrigatórias quando não é inevitável.
- **Prazo de 30 dias:** o painel de 180 dias mostra as pendentes (atrasadas primeiro), a taxa de revisão no prazo e a contagem por classificação e por fator.

## Consequências
- **Migration 227:** `death_reviews` (única por óbito, `so_insercao`).
- **API:** `GET /api/v1/death-reviews`, `POST /api/v1/patient-deaths/:id/review`.
- **Aba "Comissão de óbitos"** (Gerencial). e2e 98zzzzzzzzzzzzl.
