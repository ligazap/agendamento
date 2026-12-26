---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, fila]
---
# ADR-601: Espera dos prioritários

## Contexto
Não havia como mostrar se a prioridade da Lei 10.048/2000 era cumprida na prática.

## Decisão
- `GET /queue/priority-wait?de=&ate=&limite=` (recepção e admin, até 31 dias): espera até a 1ª chamada dos prioritários e dos demais por dia e sala, com média, p90 e quantos passaram do limite.
- Dia e sala em que o prioritário esperou mais que os demais ficam em destaque.

## Consequências
- Sem tabela nova: usa a chegada e a 1ª chamada das senhas.
