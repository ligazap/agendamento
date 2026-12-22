---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, enfermagem]
---
# ADR-323: Balanço hídrico

## Contexto
O balanço hídrico orienta a reposição e o diurético; somas feitas à mão no papel erram e se perdem na troca de plantão.

## Decisão
- **Lançamentos:** entradas (oral, venosa, enteral, hemoderivado) e saídas (diurese, dreno, vômito, evacuação), em mL, com o horário (não futuro, até 48 h; mais antigo → 422). Categoria trocada → 400; o banco confere.
- **Período:** 24 horas a partir das 7h.
- **Saldo e alertas:** acima de +1.500 ou abaixo de −1.500 mL; diurese abaixo de 400 mL no período fechado.
- Só inserção.

## Consequências
- **Migration 225:** `fluid_balance_entries`.
- **API:** `GET/POST /api/v1/fluid-balance`.
- **Aba "Balanço hídrico"** (Assistencial). e2e 98zzzzzzzzzzzza.
