---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, tabagismo, assistencial, oncologia]
---
# ADR-509: Avaliação para cessação do tabagismo

Parte da leva 17 (ADR-503 a ADR-512): chaves restritas, utilidades e cessação do tabagismo. Nada pago nem externo (ADR-006).

## Contexto
Parar de fumar melhora a resposta ao tratamento oncológico e a cicatrização, mas o programa não tinha registro no sistema.

## Decisão
- **Avaliação:** cigarros por dia, anos fumando (maços-ano), teste de Fagerström (calculado no servidor, 0 a 10, com o grau de dependência), fase de motivação e data de parada (até 60 dias).
- **Um por paciente:** um acompanhamento aberto por vez (`ACOMPANHAMENTO_ABERTO`).
- **Código:** `TB-000001`.

## Consequências
- **Plano:** livre (Assistencial); tela filha do PEP.
- **Tabelas:** `smoking_cessation` e `smoking_followups`.
- **Migration:** 243.
