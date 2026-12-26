---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, agenda]
---
# ADR-624: Quadro de horários do mês

## Contexto
Não havia uma visão da escala do mês por especialidade para imprimir e afixar/enviar à equipe.

## Decisão
- `GET /schedule-board?mes=AAAA-MM&especialidade_id?`: a grade vigente no mês, por dia da semana, com horário, quem atende (médico ou equipamento), especialidade e sala; marca a quinzenal.
- Tela "Quadro de horários" (mês + especialidade) com botão imprimir. Mês inválido → 400.

## Consequências
- Só leitura; sai da grade vigente, não dos agendamentos.
