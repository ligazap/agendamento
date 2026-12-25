---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-585: Cortesia com aprovação

## Contexto
A recepção dava cortesia sem registro nem aprovação.

## Decisão
- Tabela `courtesy_requests`: pedido para conta particular em aberto (`particular_pendente`, valor > 0), com motivo; um pendente por conta (409).
- `GET/POST /courtesy-requests` (recepção, faturamento, admin); `POST /courtesy-requests/:id/decide {aprovar, observacao}` só o admin; quem pediu não decide (403 MESMA_PESSOA); negar exige motivo.
- Aprovada: a conta fica com valor zero, desconto total com "Cortesia aprovada: motivo" e situação `particular_pago`; se a conta mudou, 409.

## Consequências
- Não usa `isento_coberto`, que vira faturado na baixa.
- Auditoria no pedido, na decisão e na conta.
