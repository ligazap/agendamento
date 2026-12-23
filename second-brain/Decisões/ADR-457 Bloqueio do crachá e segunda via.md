---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, facilidades, crachas]
---
# ADR-457: Bloqueio do crachá e segunda via

Parte da leva 12 de melhorias (ADR-450 a ADR-459): facilidades da equipe. Nada pago nem externo (ADR-006).

## Contexto
Crachá perdido ou roubado pode ser usado por outra pessoa.

## Decisão
- **Bloquear:** por perda, roubo, dano ou outro motivo, com observação.
- **Segunda via:** opcional, emitida junto com o bloqueio. O novo crachá aponta o anterior e mantém a validade (ou 1 ano, se já vencido).
- **Devolução:** no desligamento.
- **Situação definitiva:** crachá bloqueado ou devolvido não volta a ser ativo.

## Consequências
- **Auditoria:** `bloquear_cracha`, `emitir_segunda_via` e `devolver_cracha`.
