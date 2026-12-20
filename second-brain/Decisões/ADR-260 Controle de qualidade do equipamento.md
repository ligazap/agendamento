---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, equipamentos, qualidade]
---
# ADR-260: Controle de qualidade do equipamento

## Contexto
O teste diário dos equipamentos (fantoma do PET-CT, calibração da TC, controle da mamografia) era planilha à parte: nada impedia o exame num equipamento sem teste ou reprovado.

## Decisão
- **Equipamento (admin):** marca os que pedem o teste diário; auditado.
- **Teste (equipe):** aprovado ou reprovado (reprovado exige a observação), sempre na data de hoje; vale o último do dia; só inserção.
- **Check-in:** 422 `QC_PENDENTE` sem teste hoje; 422 `QC_REPROVADO` com o último reprovado. Um novo teste aprovado libera.
- **Reprovado no dia:** a busca não oferece o equipamento nesse dia e a marcação recusa (409 `EQUIPAMENTO_REPROVADO_QC`; filtro único da busca).
- **Painel do dia:** equipamentos marcados, último teste, quantos testes e exames.

## Consequências
- **Migration 210:** `equipments.requires_daily_qc`, `equipment_qc_tests`.
- **API:** `GET /api/v1/qc-equipments`, `PUT /api/v1/qc-equipments/:id`, `POST /api/v1/equipments/:id/qc`, `GET /api/v1/qc?data=`.
- **Aba "Controle de qualidade"** (SADT).
- e2e 98zzzzzzzzzp.
