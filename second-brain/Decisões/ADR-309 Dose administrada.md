---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, medicina-nuclear, radiofarmacia]
---
# ADR-309: Dose administrada

## Contexto
A atividade efetivamente injetada é a medida da seringa menos o resíduo, e precisa ficar registrada e próxima da prescrita.

## Decisão
- **Registro (farmácia, admin):** no exame iniciado ou realizado (senão 422 ATENDIMENTO_NAO_INICIADO). Uma por agendamento; só inserção.
  - Dados: radiofármaco, atividade prescrita, seringa antes e resíduo depois (MBq).
  - Atividade líquida = seringa − resíduo.
- **Desvio:** mais de 10% da prescrita exige a justificativa (o banco confere).
- **Ativímetro:** com o ativímetro informado, exige a constância do dia (ADR-299).
- **Painel do dia:** as doses e os exames em atendimento ou realizados ainda sem dose.

## Consequências
- **Migration 222:** `administered_doses` (trava `so_insercao`; o banco confere a líquida e a justificativa).
- **API:**
  - `GET /api/v1/administered-doses?data=`;
  - `POST /api/v1/appointments/:id/administered-dose`.
- **Aba "Dose administrada"** (SADT). e2e 98zzzzzzzzzzzm.
