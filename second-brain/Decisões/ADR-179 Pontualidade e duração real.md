---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, indicadores, pontualidade]
---
# ADR-179: Pontualidade e duração real

## Contexto
A duração de cada procedimento na grade foi definida uma vez e nunca conferida. Atrasos se acumulavam no dia, e não havia número para mostrar ao médico nem para ajustar a grade.

## Decisão
- **Registro:** o banco grava o início (em atendimento) e o fim (realizado) de cada atendimento, por gatilho, qualquer que seja o caminho da baixa.
- **Por profissional:** atraso no início (mediana e 90%) e a parte atendida até 10 min do horário.
- **Por procedimento:** duração real (mediana) x prevista. Com 5 atendimentos ou mais e diferença de 20% ou mais, a sugestão de ajustar a duração (múltiplo de 5 min).
- **Fora da conta:** atendimento sem início registrado; menos de 1 min entre o início e o fim é baixa direta e não conta como duração.
- **Período:** até um ano; o padrão são os últimos 30 dias.

## Consequências
- **Migration 165:** colunas `started_at` e `finished_at` em `appointments` e o gatilho `appointments_tempos`.
- **API:** `GET /api/v1/punctuality?de=&ate=&profissional_id=`.
- **Aba "Pontualidade"** (prefixo `kj`).
- **e2e 98zzzzt.**
