---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, voluntariado]
---
# ADR-473: Presença e horas de voluntariado

Parte da leva 14 de melhorias (ADR-470 a ADR-479): voluntariado, refeitório da equipe e empréstimo de itens. Nada pago nem externo (ADR-006).

## Contexto
As horas dos voluntários servem para declarações e para mostrar o impacto do programa.

## Decisão
- **Presença (toda a equipe):** entrada só no dia do turno, saída depois da entrada, falta no dia ou depois, cancelamento antes do turno.
- **Horas:** contadas entre a entrada e a saída.
- **Relatório:** `GET /support/volunteers/hours?de=&ate=`, por voluntário e área.

## Consequências
- **Auditoria:** `presenca_entrada`, `presenca_saida`, `presenca_falta` e `presenca_cancelar`.
