---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-609: Fechamento da agenda do dia

## Contexto
As faltas eram marcadas uma a uma, ou ficavam como "agendado" para sempre.

## Decisão
- `GET /agenda-close?dia=` lista quem passou da hora sem chegar (sem senha), quem ainda está por vir e quem está em atendimento sem encerrar. Dia futuro → 422.
- `POST /agenda-close` marca as faltas de uma vez pela regra de sempre (`changeStatus`: taxa, fila de espera, mensagem do WhatsApp), mantendo os escolhidos. Tabela `agenda_closures` (um fechamento por dia) guarda quem fechou e os ids; de novo → 409 `DIA_FECHADO`.

## Consequências
- Recepção e admin; tela "Fechamento do dia".
