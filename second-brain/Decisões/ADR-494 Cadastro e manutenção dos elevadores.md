---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, apoio, elevadores]
---
# ADR-494: Cadastro e manutenção dos elevadores

Parte da leva 16 de melhorias (ADR-491 a ADR-500): necrotério, elevadores e intérpretes. Nada pago nem externo (ADR-006). Migration 241.

## Contexto
Elevador de maca parado atrasa transferência de paciente grave. A manutenção preventiva mensal e a inspeção anual são exigidas pelas normas municipais.

## Decisão
- **Tabelas:** `elevators` (código, local, tipo social, maca ou carga) e `elevator_maintenance` (preventiva, corretiva ou inspeção anual, data, empresa terceirizada opcional da leva 15, técnico, resultado).
- **Regras:** só o admin cadastra; código único; manutenção não é futura; pendência exige descrição.
- **Vencimento:** preventiva há mais de 30 dias, inspeção há mais de 365.

## Consequências
- A empresa vem de `contractor_companies` (ADR-481).
