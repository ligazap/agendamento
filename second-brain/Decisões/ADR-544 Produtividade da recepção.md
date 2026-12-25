---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, gestao]
---
# ADR-544: Produtividade da recepção

## Contexto
A gestão não via o volume de trabalho de cada atendente.

## Decisão
- Tela de admin **Produtividade da recepção** (`GET /reception/productivity`, até 92 dias), calculada pela auditoria: agendamentos, remarcações, confirmações, check-ins, cancelamentos, cadastros e atualizações por atendente, e a média entre o horário marcado e o check-in.

## Consequências
- Sem tabela nova; serve para dimensionar a equipe, não para punir.
