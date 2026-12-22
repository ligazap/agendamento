---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, sadt, ressonancia, seguranca]
---
# ADR-297: Acompanhante na RM

## Contexto
A triagem de segurança da ressonância (ADR-229) cobre o paciente, mas quem entra na sala do magneto com ele (zona IV) corre os mesmos riscos.

## Decisão
- **Triagem por pessoa (vários por exame):**
  - marcapasso ou neuroestimulador, implante metálico, fragmento metálico, gestação;
  - confirmação de que retirou objetos metálicos, cartões e eletrônicos (sem ela → 422 RETIRE_OBJETOS, nada é gravado).
- **Resultado:** qualquer risco = impedido; sem risco = liberado. O banco confere a coerência.
- **Escopo:** só exame de ressonância (422 NAO_E_RESSONANCIA) marcado ou em atendimento.
- **Painel do dia.**

## Consequências
- **Migration 219:** `mri_companion_screenings` (trava `so_insercao`).
- **API:** `POST /api/v1/appointments/:id/mri-companion`, `GET /api/v1/mri-companions?data=`.
- **Aba "Acompanhante na RM"** (preparo). e2e 98zzzzzzzzzzza.
