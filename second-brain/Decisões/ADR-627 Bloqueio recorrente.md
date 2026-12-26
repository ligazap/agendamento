---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, agenda]
---
# ADR-627: Bloqueio recorrente

## Contexto
O bloqueio de agenda (feriados, manutenção, férias) era sempre um período corrido. Faltava repetir o mesmo bloqueio nos dias da semana (ex.: "toda terça de manhã, reunião clínica") sem criar um a um.

## Decisão
- `POST /blocks/recurring` (recepção): `escopo`, `recurso_id`, `data_inicio`, `data_fim`, `dias_semana[]` (0–6), `hora_inicio?`/`hora_fim?` (sem horas = dias inteiros), `motivo`. Cria **um bloqueio por data** do período que caia num dos dias da semana, reaproveitando o `criar` (idempotente, respeitado por toda a agenda via `slot_conflicts`).
- Período de no máximo 1 ano (422 `PERIODO_LONGO`); nenhuma data nos dias escolhidos → 422 `SEM_DATAS`. Auditado como `bloqueio_recorrente`.
- Melhoria ligada (ADR-142): ao criar qualquer bloqueio, a tela oferece mandar os **agendamentos afetados** direto para a **Remarcação em lote**.

## Consequências
- Só interface + serviço; sem migration (reaproveita `schedule_blocks`).
- Para desfazer, remove-se cada bloqueio como hoje (a remoção esvazia o período e fica na auditoria).
