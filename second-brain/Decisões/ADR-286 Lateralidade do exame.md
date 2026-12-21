---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, seguranca, preparo]
---
# ADR-286: Lateralidade do exame

## Contexto
A troca de lado (mama, membro) é um evento adverso evitável. O lado precisa constar no exame e ser conferido com o paciente e o pedido antes de começar (time-out).

## Decisão
- **Regra (admin):** procedimentos que exigem o lado; um ativo por procedimento.
- **Lado do exame:** direito, esquerdo ou bilateral. A correção pede o motivo, e o mesmo lado de novo → 409. Só inserção, vale o mais recente.
- **Conferência:** o lado conferido igual ao informado libera; diferente fica registrado com a observação e mantém o bloqueio até a correção e uma nova conferência.
- **Check-in:**
  - sem lado → 422 LATERALIDADE_PENDENTE;
  - sem a conferência do lado vigente → 422 LATERALIDADE_NAO_CONFERIDA;
  - conferência divergente → 422 LADO_DIVERGENTE.
- **Painel do dia** e as divergências do período.

## Consequências
- **Migration 216:** `laterality_procedures` (trava `regra_so_desativa`), `exam_lateralities` e `exam_laterality_checks` (trava `so_insercao`).
- **API:**
  - `GET/POST /api/v1/laterality-procedures` (+`/:id/deactivate`);
  - `POST /api/v1/appointments/:id/laterality` e `/laterality/check`;
  - `GET /api/v1/exam-lateralities?data=&dias=`.
- **Aba "Lateralidade do exame"** (preparo). e2e 98zzzzzzzzzzo.
