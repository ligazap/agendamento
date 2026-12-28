---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, agenda, interface]
---
# ADR-682: Agenda da semana

## Contexto
O usuário comparou o Croft com o Conceive. Lá, uma tela mostra a semana de vários profissionais lado a lado. No Croft, a agenda abria um profissional e um dia por vez.

## Decisão
- `GET /api/v1/schedule-week`: segunda a domingo da semana do dia pedido, até 10 agendas por página, com filtro por tipo, especialidade e profissional.
- Usa o mesmo cálculo da agenda do dia (ADR-222), que passou a aceitar vários dias. Assim, os totais das duas telas batem, e o número de consultas ao banco não cresce com os dias.
- Horário livre abre o Novo agendamento com o profissional e o dia. O paciente aparece com o primeiro nome e a inicial; o clique abre os detalhes.
- Dia inteiro bloqueado vira um aviso só, com o motivo. O recesso fica no bloqueio, e não no nome do profissional, como no Conceive.

## Consequências
- Sem migration. Imprimir usa a impressão do navegador.
