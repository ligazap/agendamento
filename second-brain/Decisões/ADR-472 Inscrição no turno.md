---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, voluntariado]
---
# ADR-472: Inscrição no turno

Parte da leva 14 de melhorias (ADR-470 a ADR-479): voluntariado, refeitório da equipe e empréstimo de itens. Nada pago nem externo (ADR-006).

## Contexto
Inscrever quem não pode atuar ou em dois lugares ao mesmo tempo gera falhas no atendimento.

## Decisão
- **Regras:**
  - área habilitada;
  - termo válido na data do turno;
  - vaga disponível;
  - nenhum outro turno no mesmo horário (409 `CHOQUE_DE_HORARIO`);
  - não estar inscrito duas vezes (índice único).
- **Tela:** só oferece os voluntários aptos para aquele turno.
- **Tabela** `volunteer_signups`.

## Consequências
- **Auditoria:** `inscrever_voluntario`.
