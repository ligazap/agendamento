---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-545: Cadastros incompletos

## Contexto
Faltava nome da mãe, sexo, endereço ou carteirinha descobertos só no faturamento.

## Decisão
- Tela **Cadastros incompletos** (`GET /patients-incomplete?dias=`): pacientes com agendamento nos próximos 3 a 30 dias e o que falta (nome da mãe, sexo, raça/cor, endereço, CPF, carteirinha de convênio), com atalho para a ficha.

## Consequências
- A recepção completa antes da chegada.
