---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, rotina, chaves]
---
# ADR-407: Chave atrasada

Parte da leva 7 de melhorias (ADR-400 a ADR-409): rotina administrativa do setor. Nada pago nem externo (ADR-006).

## Contexto
Chave que não volta no fim do turno é risco de segurança.

## Decisão
- **Atrasada:** chave fora há mais de 12 horas fica marcada em vermelho na lista e conta no resumo e no contador do menu.

## Consequências
- **Limite:** fixo (12 h) no serviço. Se cada hospital precisar de outro valor, vira configuração.
