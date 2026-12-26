---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, portal]
---
# ADR-608: Reagendar a falta pelo portal

## Contexto
O portal mostrava "Sentimos sua falta" com um link para marcar do zero.

## Decisão
- O link leva a `/portal/reagendar/:id`: escolhe um novo horário do mesmo atendimento e cria o agendamento ligado à falta (`remarcacaoTela.reagendar`). A falta continua falta.
- Recusas: falta já reagendada, falta com mais de 60 dias e agendamento que não é falta.

## Consequências
- A mensagem de falta do WhatsApp continua oferecendo remarcar.
