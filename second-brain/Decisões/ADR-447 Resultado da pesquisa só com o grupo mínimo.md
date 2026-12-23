---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, engajamento, clima]
---
# ADR-447: Resultado da pesquisa só com o grupo mínimo

Parte da leva 11 de melhorias (ADR-440 a ADR-449): engajamento da equipe. Nada pago nem externo (ADR-006).

## Contexto
Resultado de poucas pessoas permite deduzir quem respondeu o quê.

## Decisão
- **Liberação:** o resultado sai só quando a pesquisa tem o número mínimo de respostas.
- **Por setor:** só os setores que alcançam o mínimo aparecem; os demais são apenas contados como ocultos.
- **Comentários:** saem em ordem aleatória.
- **Acesso:** só o admin vê o resultado.

## Consequências
- **Setor opcional:** sem diferença de maiúsculas e espaços.
