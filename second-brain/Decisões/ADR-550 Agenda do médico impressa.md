---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, agendamento]
---
# ADR-550: Agenda do médico impressa

## Contexto
Médicos pedem a lista do dia em papel.

## Decisão
- Botão **Imprimir** na grade do dia do prestador (Novo agendamento): abre a grade como está na tela (hora, situação, paciente, prontuário, idade, serviço, convênio) com uma coluna para anotações; gerada no navegador, sem rota nova.

## Consequências
- Sem dado novo: imprime o que a equipe já vê.
