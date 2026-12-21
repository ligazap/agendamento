---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, agenda, medicina-nuclear, seguranca]
---
# ADR-265: Isolamento pós-iodoterapia

## Contexto
Depois da dose de iodo-131, o paciente fica isolado em casa por alguns dias (radiação). A agenda marcava consultas e exames presenciais nesse período, e o paciente ia ao hospital ou faltava.

## Decisão
- **Dose (equipe):** data, atividade em mCi e dias de isolamento definidos pela medicina nuclear (1 a 30); uma por período; só cancelada (registro errado), com o motivo na auditoria.
- **Durante o isolamento** (da data da dose ao último dia): nenhuma marcação do paciente, 409 `ISOLAMENTO_IODOTERAPIA` com a data final; a busca não oferece esses dias (filtro único da busca).
- **Ao registrar:** a resposta lista os agendamentos já marcados no período, para remarcar.
- **Painel:** pacientes em isolamento hoje ou com dose futura, com os agendamentos para remarcar.

## Consequências
- **Migration 211:** `radioiodine_doses` (trava `periodo_so_cancela`).
- **API:** `POST /api/v1/radioiodine-doses` (+`/:id/cancel` com o motivo), `GET /api/v1/radioiodine-doses`.
- **Aba "Isolamento pós-iodoterapia"** (Preparo e confirmação).
- e2e 98zzzzzzzzzu.
