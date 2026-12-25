---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-543: Responsáveis na ficha

## Contexto
Os responsáveis (ADR de responsáveis) ficavam numa tela separada.

## Decisão
- Aba **Responsáveis** da ficha usa a API existente (`/guardians/patient`, `POST /guardians`, `/guardians/:id/revoke`): lista, novo responsável e revogação com motivo.

## Consequências
- Sem tabela nova.
