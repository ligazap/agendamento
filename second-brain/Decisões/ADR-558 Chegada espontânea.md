---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-558: Chegada espontânea

## Contexto
Quem chega sem agendamento obriga a recepção a fazer um encaixe e depois registrar a chegada: dois passos.

## Decisão
- Em Novo agendamento, **Chegou sem agendamento** (recepção; médico e dia de hoje escolhidos): `POST /queue/walk-in` cria o encaixe no próximo múltiplo de 5 minutos, com o motivo "Chegada sem agendamento", e já gera a senha (`queue_tickets.walk_in`).
- Quem já tem senha aguardando ou chamada hoje recebe 409. Valem as regras do encaixe e da cobertura; os avisos (ex.: carência) voltam na resposta.

## Consequências
- A fila mostra "sem agendamento" na senha.
- Diferente da agenda sem hora marcada (ADR-174), que é um horário reservado.
