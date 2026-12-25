---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-590: Pausa do guichê

## Contexto
O guichê em intervalo continuava recebendo chamadas e não havia registro do tempo parado.

## Decisão
- Tabela `reception_desk_pauses`: motivo (intervalo, almoço, reunião, suporte, outro com observação), início e fim; uma pausa aberta por guichê.
- `POST /queue/desks/:id/pause` e `/resume` (recepção, farmácia, admin); `GET /queue/desk-pauses?dia=`, com as pausas e os minutos do dia por guichê.
- O guichê em pausa não chama (409 GUICHE_EM_PAUSA).

## Consequências
- Na tela Guichês, o botão pausa ou retoma o guichê escolhido.
