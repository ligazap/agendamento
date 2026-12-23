---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, rotina, achados]
---
# ADR-405: Entrega e descarte de achados

Parte da leva 7 de melhorias (ADR-400 a ADR-409): rotina administrativa do setor. Nada pago nem externo (ADR-006).

## Contexto
É preciso saber a quem o item foi entregue ou por que foi descartado.

## Decisão
- **Entregar:** qualquer pessoa da equipe registra a quem entregou (`POST /routine/lost-found/:id/hand-over`).
- **Descartar:** só o admin, com o motivo (`POST /routine/lost-found/:id/discard`).
- **Coerência:** o banco exige a quem foi entregue ou o motivo do descarte.

## Consequências
- **Respostas:** dar baixa de novo → 409.
- **Auditoria:** `devolver_achado` e `descartar_achado`.
