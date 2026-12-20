---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, hemodialise, contraste]
---
# ADR-253: Paciente em diálise

## Contexto
O programa de hemodiálise (escala e turno) já existia, mas a agenda de exames não o via: o paciente era marcado no horário da sessão, e o exame com contraste não era combinado com a nefrologia.

## Decisão
- **Configuração (admin):** início dos turnos 1, 2 e 3 (em ordem) e margem antes e depois da sessão (0 a 180 min); uma ativa; só desativada. Sem ela, a regra não vale.
- **Exame no dia da escala e no horário do turno (com a margem e a duração da sessão):** 422 `DIALISE_NO_HORARIO`; a busca não oferece esses horários (filtro único da busca).
- **Exame com contraste (iodado ou gadolínio):** aviso com o turno e a próxima sessão, para a nefrologia combinar a diálise depois do exame.
- **Painel:** os exames dos próximos dias de pacientes em diálise, com o contraste e a próxima sessão.

## Consequências
- **Migration 208:** `dialysis_exam_settings`.
- **API:** `GET/POST /api/v1/dialysis-exam-settings` (+`/:id/deactivate`), `GET /api/v1/dialysis-exams?dias=`.
- **Aba "Paciente em diálise"** (Preparo e confirmação).
- e2e 98zzzzzzzzzi.
