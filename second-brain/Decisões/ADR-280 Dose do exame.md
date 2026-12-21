---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, radiacao, qualidade]
---
# ADR-280: Dose do exame

## Contexto
A proteção radiológica pede o registro da dose de cada exame com radiação e a comparação com os níveis de referência diagnóstica (DRL) do serviço. Até aqui o sistema só alertava sobre a dose acumulada do paciente (ADR-234).

## Decisão
- **Nível de referência (admin):** por procedimento e métrica (CTDIvol, DLP, DAP, dose glandular média, atividade administrada); um ativo por par, só desativado.
- **Registro da dose** no exame em atendimento ou realizado (senão 422 EXAME_NAO_ATENDIDO); uma por métrica (409 DOSE_JA_REGISTRADA); o nível vigente fica gravado junto.
- **Acima da referência:** exige a justificativa (422 JUSTIFICATIVA_OBRIGATORIA), registrada também na auditoria.
- **Painel do período:** por procedimento e métrica a mediana, o P75 e o percentual acima do nível; a mediana acima do nível pede revisão do protocolo.

## Consequências
- **Migration 215:** `dose_reference_levels` (trava `regra_so_desativa`) e `exam_doses` (trava `so_insercao`).
- **API:** `GET/POST /api/v1/dose-reference-levels` (+`/:id/deactivate`), `POST /api/v1/appointments/:id/doses`, `GET /api/v1/exam-doses?dias=`.
- **Aba "Dose do exame"** (SADT). e2e 98zzzzzzzzzzk.
