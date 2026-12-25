---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-579: Trocar a senha de sala

## Contexto
Quando o médico muda de consultório, a recepção cancelava e gerava outra senha, perdendo a ordem de chegada.

## Decisão
- `POST /queue/tickets/:id/transfer {sala_id, motivo}` (recepção, admin): só senha aguardando ou ausente, de hoje; mesma sala → 422 MESMA_SALA.
- Mantém código, chegada e prioridade; conta as transferências (`transfer_count`) e zera o aviso de vez; o agendamento não muda.
- Botão "Trocar sala" na fila.

## Consequências
- Auditoria `transferencia` com de e para.
