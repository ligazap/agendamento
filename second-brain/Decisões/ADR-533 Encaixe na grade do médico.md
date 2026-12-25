---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, agendamento]
---
# ADR-533: Encaixe na grade do médico

## Contexto
O encaixe ficava num formulário à parte, com sala e profissional escolhidos de novo, e podia sair fora da agenda do médico.

## Decisão
- No Novo agendamento, o botão **Encaixe** só fica ativo com o médico escolhido e um dia (hoje ou futuro) marcado no calendário.
- O diálogo pede só o **horário** e a **justificativa** (e a agenda, se o médico tiver mais de uma no dia). Sala, procedimento e profissional vêm da agenda escolhida (`agendas[].sala_id` no `/schedule-day`).
- O encaixe entra na grade do dia como linha própria (`fora_da_grade`) e conta como **uma vaga a mais, ocupada**, mantendo `vagas = livres + ocupadas + bloqueadas + reservadas`.

## Consequências
- Sem campos repetidos; o encaixe aparece no lugar certo da agenda do médico.
