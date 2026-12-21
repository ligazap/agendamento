---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, laudos]
---
# ADR-273: Distribuição de laudos

## Contexto
O laudador era escolhido só no início do laudo. Sem a distribuição, os exames pendentes acumulavam com quem pegava primeiro e não havia a carga por radiologista nem a garantia de que o médico lauda aquela modalidade.

## Decisão
- **Competências (admin):** as modalidades que cada médico lauda (PET-CT, tomografia, ressonância, ultrassom, mamografia, outros); só desativadas.
- **Distribuir (equipe):** cada exame realizado com o laudo pendente e sem atribuição vai para o radiologista da modalidade com a menor carga aberta (atribuídos e não liberados); urgentes primeiro (ADR-272). Exame sem radiologista da modalidade fica sem atribuição e é contado.
- **Atribuir ou reatribuir à mão:** só a quem tem a competência (422 SEM_COMPETENCIA); a reatribuição exige o motivo. Histórico só inserção; vale a atribuição mais recente.
- **Início do laudo:** sem médico informado, vale o atribuído; outro médico → 409 LAUDO_ATRIBUIDO_A_OUTRO (reatribua antes). A fila de laudos mostra `atribuido_a`.
- **Painel:** carga por radiologista (pendentes, em laudo, liberados em 7 dias), sem atribuição por modalidade e a fila aberta.

## Consequências
- **Migration 213:** `radiologist_competencies` (trava `regra_so_desativa`) e `report_assignments` (trava `so_insercao`).
- **API:** `GET/POST /api/v1/radiologist-competencies` (+`/:id/deactivate`), `POST /api/v1/report-assignments/distribute`, `POST /api/v1/reports/:id/assign`, `GET /api/v1/report-assignments`.
- **Aba "Distribuição de laudos"** (SADT).
- e2e 98zzzzzzzzzzc.
