---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, convenios]
---
# ADR-540: Elegibilidade do convênio

## Contexto
A recepção descobria na hora do faturamento que a carteirinha venceu ou o procedimento não tinha cobertura.

## Decisão
- `GET /patients/:id/elegibilidade` confere convênio inativo, plano e carteirinha, validade vencida ou a vencer em 30 dias, carteirinha digitalizada e a cobertura do procedimento (`evaluateCoverage`); resultado elegível, atenção ou inelegível.
- Cada conferência fica em `eligibility_checks` e na linha do tempo. Aparece na ficha e no resumo de confirmação do agendamento por convênio.

## Consequências
- Conferência interna, sem integração paga com operadoras (ADR-006).
