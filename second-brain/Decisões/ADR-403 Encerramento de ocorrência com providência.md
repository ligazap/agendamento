---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, rotina, ocorrencias]
---
# ADR-403: Encerramento de ocorrência com providência

Parte da leva 7 de melhorias (ADR-400 a ADR-409): rotina administrativa do setor. Nada pago nem externo (ADR-006).

## Contexto
Sem registrar o que foi feito, a mesma ocorrência volta sem histórico.

## Decisão
- **Encerrar:** só o admin encerra (`POST /routine/occurrences/:id/close`), com a providência obrigatória (mínimo 5 caracteres). O banco exige nota, autor e data.
- **Consultar:** as encerradas ficam 60 dias na lista.

## Consequências
- **Respostas:** encerrar de novo → 409.
- **Auditoria:** `encerrar_ocorrencia`.
