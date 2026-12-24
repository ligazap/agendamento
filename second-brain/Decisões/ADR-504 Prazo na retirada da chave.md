---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, chaves, apoio]
---
# ADR-504: Prazo na retirada da chave

Parte da leva 17 (ADR-503 a ADR-512): chaves restritas, utilidades e cessação do tabagismo. Nada pago nem externo (ADR-006).

## Contexto
O limite de 12 h da ADR-407 era fixo: a chave levada para uma tarefa de 2 h só aparecia como atrasada 10 h depois.

## Decisão
- **Prazo:** a retirada aceita `horas` de 1 a 24 (`key_loans.due_at`, com regra no banco: até 24 h depois da retirada).
- **Padrão:** sem prazo informado vale o limite de 12 h, como nas retiradas antigas (`due_at` nulo).
- **Devolução:** responde se atrasou; o histórico marca a devolução com atraso.

## Consequências
- **Resumo e contador:** chave atrasada é a que passou do prazo dela.
- **Migration:** 243.
