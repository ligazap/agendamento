---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, laboratorio]
---
# ADR-246: Plaquetas antes da biópsia

## Contexto
Paciente em quimioterapia costuma ter plaquetas baixas. Biópsia com plaquetas abaixo do mínimo sangra; o hemograma recente precisava ser conferido à mão.

## Decisão
- **Vale para os procedimentos com risco de sangramento** (ADR-233).
- **Configuração (admin):** mínimo (20 mil a 150 mil/mm³) e validade do hemograma (1 a 30 dias); uma ativa; só desativada.
- **Marcação:** aviso do hemograma exigido.
- **Check-in:** sem plaquetas liberadas no laboratório na validade → 422 `PLAQUETAS_PENDENTE`; abaixo do mínimo → 422 `PLAQUETAS_BAIXAS` com o valor.
- **Liberação médica (admin):** médico e motivo, uma por agendamento, só inserção; recusada quando as plaquetas já estão no mínimo.
- **Painel do dia:** a última contagem e a situação (ok, baixa, pendente, liberado).

## Consequências
- **Migration 206:** `platelet_settings`, `platelet_releases`.
- **API:** `GET/POST /api/v1/platelet-settings` (+`/:id/deactivate`), `POST /api/v1/appointments/:id/platelet-release`, `GET /api/v1/platelets?data=`.
- **Aba "Plaquetas antes da biópsia"** (Preparo e segurança).
- e2e 98zzzzzzzzzb.
