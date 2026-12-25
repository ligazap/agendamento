---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-575: Guichês da recepção

## Contexto
Hospitais com guichê de cadastro antes do consultório não tinham essa etapa na fila.

## Decisão
- Etapa opcional por hospital (`reception_desk_settings`, admin, exige um guichê ativo). Ligada, a senha nasce com `desk_stage = guiche`; desligada, nada muda.
- Guichês (`reception_desks`, nome único entre os ativos). `POST /queue/desk-next` e `/queue/tickets/:id/desk-call` chamam (TV e voz: "Senha N 5, Guichê 2", nos painéis sem filtro de sala); `/desk-release` libera para a fila da sala com a mesma senha.
- No guichê, a sala não chama nem inicia (409 NO_GUICHE) e o "próximo da sala" pula a senha.

## Consequências
- A espera da sala continua contada da chegada.
