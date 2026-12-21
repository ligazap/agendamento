---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, laudos, qualidade]
---
# ADR-283: Tempo de laudo

## Contexto
O tempo entre a realização do exame e a liberação do laudo (TAT) é o principal indicador da radiologia, mas não havia meta nem medida.

## Decisão
- **Meta por modalidade (admin):** 1 a 720 horas; uma ativa por modalidade, só desativada.
- **Painel do período:** horas do fim do exame à liberação; por modalidade e por radiologista a mediana, o P90 e o percentual na meta; os urgentes à parte; e os laudos abertos já fora da meta.
- **Correção:** `GET /reports/:tipo` aceitava qualquer texto e escondia `GET /reports/:id`; agora só nomes de relatório.

## Consequências
- **Migration 215:** `report_tat_targets` (trava `regra_so_desativa`).
- **API:** `GET/POST /api/v1/report-tat-targets` (+`/:id/deactivate`), `GET /api/v1/report-tat?dias=`.
- **Aba "Tempo de laudo"** (SADT). e2e 98zzzzzzzzzzm.
