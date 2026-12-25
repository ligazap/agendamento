---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-587: Ausente automático

## Contexto
A recepção esquecia de marcar como ausente quem foi chamado várias vezes e não veio.

## Decisão
- `GET/PUT /queue/rules {ausente_apos}` (admin): 2 a 10 chamadas, ou desligado.
- Rechamar a senha que já teve esse número de chamadas a marca como ausente (`auto_absent`), sem chamar de novo; chamar o próximo da sala faz o mesmo com quem chegou ao limite naquela sala.
- A volta à fila pela recepção tira a marca.

## Consequências
- Auditoria `ausente_automatico`.
