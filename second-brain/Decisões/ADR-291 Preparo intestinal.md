---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, preparo]
---
# ADR-291: Preparo intestinal

## Contexto
Enterografia, colonografia e exames de abdome com preparo dependem do preparo intestinal. Um preparo inadequado faz perder o exame e o horário.

## Decisão
- **Regra (admin):** procedimentos que exigem o preparo; um ativo por procedimento.
- **Prescrição:** esquema (PEG, picossulfato, manitol, bisacodil, só dieta), orientações e prescritor. Só inserção; vale a mais recente.
- **Conferência na chegada:** adequado, parcial ou inadequado (com observação). Vale a mais recente.
- **Check-in:**
  - sem prescrição → 422 PREPARO_INTESTINAL_PENDENTE;
  - sem conferência → 422 PREPARO_NAO_CONFERIDO;
  - inadequado → 422 PREPARO_INADEQUADO;
  - parcial libera.
- **Aviso** na marcação e **painel do dia**.

## Consequências
- **Migration 217:** `bowel_prep_procedures` (trava `regra_so_desativa`), `bowel_preps` e `bowel_prep_checks` (trava `so_insercao`).
- **API:**
  - `GET/POST /api/v1/bowel-prep-procedures` (+`/:id/deactivate`);
  - `POST /api/v1/appointments/:id/bowel-prep` e `/bowel-prep/check`;
  - `GET /api/v1/bowel-preps?data=`.
- **Aba "Preparo intestinal"** (preparo). e2e 98zzzzzzzzzzr.
