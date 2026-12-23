---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, relogio]
---
# ADR-383: Relógio do plantão

Parte da leva 5 de melhorias de interface (ADR-380 a ADR-389). Nada pago nem externo (ADR-006).

## Contexto
Em telas cheias a equipe não via a hora do hospital, que pode diferir do relógio do computador.

## Decisão
- **Relógio:** acima do menu Minha conta, na hora do fuso do hospital, com o turno (manhã 7–13 h, tarde 13–19 h, noite).

## Consequências
- **Sem servidor:** atualiza a cada 20 s.
