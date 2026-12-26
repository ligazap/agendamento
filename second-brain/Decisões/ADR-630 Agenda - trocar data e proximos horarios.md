---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, agenda]
---
# ADR-630: Agenda — trocar data e próximos horários

## Contexto
No Novo agendamento, com um médico já aberto, clicar em outra data no calendário reabria a agenda daquele médico — o usuário queria ver primeiro os médicos do dia. E "Próximos horários livres" mostrava 5 horários, às vezes todos do mesmo médico no mesmo dia.

## Decisão
- `nvClicarDia`: trocar a data **fecha** a agenda aberta e mostra os **cartões de médico** do dia; a agenda de um médico abre só ao clicar nele. Ao fechar, o calendário volta a pintar todos os dias com vaga da busca.
- `nvProximosHtml`: passa a mostrar **uma vaga (a mais próxima) por dia e médico** (antes: por horário e médico), até 6.

## Consequências
- Só interface (`public/app.js`); sem backend. Coberto pelo teste de tela do CI.
