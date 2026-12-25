---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-563: Carências do convênio

## Contexto
O agendamento não avisava quando o plano do paciente ainda está em carência.

## Decisão
- `insurer_waiting_periods`: convênio, plano (opcional), tipo (todos, consulta, exame, cirurgia, infusão) e dias (1 a 730); tela **Carências do convênio** (admin cadastra e desativa; não apaga).
- Data de adesão ao plano no cadastro (`carteirinha_desde`). Dentro da carência: aviso no agendamento da equipe (não bloqueia: o convênio pode liberar) e motivo "erro" na elegibilidade (ADR-545).

## Consequências
- Sem a data de adesão, nada é avaliado.
