---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, servicos-internos, chamados]
---
# ADR-415: Prazo do chamado pela prioridade

Parte da leva 8 de melhorias (ADR-410 a ADR-419): serviços internos entre setores. Nada pago nem externo (ADR-006).

## Contexto
Sem prazo, tudo vira urgente ou nada é urgente.

## Decisão
- **Prazos:** alta 4 h, média 24 h, baixa 72 h, a contar da abertura.
- **Atraso:** chamado aberto ou em atendimento depois do prazo aparece como "fora do prazo" e conta no resumo e no menu.
- **Conclusão:** informa se foi no prazo.

## Consequências
- **Prazos fixos no serviço:** se cada hospital precisar de outros valores, viram configuração.
