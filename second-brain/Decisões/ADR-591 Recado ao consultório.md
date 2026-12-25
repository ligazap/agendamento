---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-591: Recado ao consultório

## Contexto
A recepção ia até a sala ou ligava para avisar o médico.

## Decisão
- Tabela `room_messages`: sala, senha de hoje (opcional), texto (até 300), urgente, leitura e resposta.
- `GET/POST /room-messages`, `POST /room-messages/:id/read` e `/reply` (equipe); resposta única (409).
- Na lista, os urgentes não lidos ficam no topo.

## Consequências
- A equipe da sala escolhe a sala na tela (fica guardada no navegador).
