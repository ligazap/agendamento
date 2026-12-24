---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, obras]
---
# ADR-486: Inspeção da obra e suspensão

Parte da leva 15 de melhorias (ADR-481 a ADR-490): prestadores terceirizados, obras com avaliação de risco de infecção (ICRA) e capelania. Nada pago nem externo (ADR-006). Migration 240.

## Contexto
A barreira montada no primeiro dia se perde se ninguém confere depois.

## Decisão
- **Tabela:** `work_inspections` (medidas conferidas, ok, observação).
- **Regras:** a inspeção confere todas as medidas da classe (`MEDIDAS_INCOMPLETAS`); falha exige descrição e suspende a obra; só o admin retoma, e só depois de uma inspeção em ordem (`INSPECAO_PENDENTE`).
- **Lista:** última inspeção, "sem inspeção hoje" e prazo vencido.

## Consequências
- Qualquer pessoa da equipe pode inspecionar.
- Obra suspensa entra no contador.
