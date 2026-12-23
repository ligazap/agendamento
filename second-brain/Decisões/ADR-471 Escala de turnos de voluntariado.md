---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, voluntariado]
---
# ADR-471: Escala de turnos de voluntariado

Parte da leva 14 de melhorias (ADR-470 a ADR-479): voluntariado, refeitório da equipe e empréstimo de itens. Nada pago nem externo (ADR-006).

## Contexto
Sem escala, há dias com três voluntários na recreação e nenhum no acolhimento.

## Decisão
- **Turno (admin e recepção):** área, local, data (de hoje até 90 dias), início e fim (até 8 horas) e vagas.
- **Tela:** as próximas duas semanas, por dia, com as vagas livres.
- **Cancelamento:** cancela também as inscrições.
- **Tabela** `volunteer_shifts`.

## Consequências
- **Auditoria:** `criar_turno` e `cancelar_turno`.
