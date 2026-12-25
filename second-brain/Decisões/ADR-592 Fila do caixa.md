---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-592: Fila do caixa

## Contexto
A lista "a receber" do caixa (ADR-042) mostra todas as contas em aberto, sem ordem de saída nem chamada.

## Decisão
- `GET /cashier-queue` (recepção, faturamento): quem terminou o atendimento hoje e tem conta particular em aberto, pela ordem de saída, com a senha e o valor.
- `POST /queue/tickets/:id/cashier-call {caixa_id}`: só com o próprio turno aberto naquele caixa (409 CAIXA_FECHADO) e conta em aberto de atendimento realizado (422); a TV sem filtro de sala mostra "Senha, Caixa".
- O recebimento continua na tela do Caixa.

## Consequências
- Complementa o ADR-042, não o substitui.
