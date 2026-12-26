---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-595: Ações nos detalhes do agendamento

## Contexto
A janela "Ver detalhes" só tinha o comprovante e a ficha; para confirmar, dar chegada ou remarcar era preciso fechar e voltar à grade.

## Decisão
- A janela de detalhes ganha os botões das ações do papel (confirmar, chegada, check-in, remarcar, reagendar, falta, cancelar, desfazer), os mesmos da grade (função `acoesDe`).

## Consequências
- Uma lista de ações só para a grade, a lista e os detalhes.
