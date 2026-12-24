---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, tabagismo, assistencial, medicamentos]
---
# ADR-510: Tratamento com prescrição

Parte da leva 17 (ADR-503 a ADR-512): chaves restritas, utilidades e cessação do tabagismo. Nada pago nem externo (ADR-006).

## Contexto
Reposição de nicotina e medicamentos precisam de quem prescreveu.

## Decisão
- **Tratamento:** aconselhamento, grupo, adesivo, goma, pastilha, bupropiona e vareniclina.
- **Prescritor:** obrigatório com qualquer medicamento ou reposição (`PRESCRITOR_OBRIGATORIO`, também regra no banco).
- **Associação:** bupropiona com vareniclina é recusada (`ASSOCIACAO_NAO_INDICADA`).

## Consequências
- **Migration:** 243.
