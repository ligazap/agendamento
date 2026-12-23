---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, facilidades, armarios]
---
# ADR-455: Devolução do armário com conferência da chave

Parte da leva 12 de melhorias (ADR-450 a ADR-459): facilidades da equipe. Nada pago nem externo (ADR-006).

## Contexto
Chave não devolvida é risco: o antigo titular ainda abre o armário.

## Decisão
- **Devolução:** registra se a chave voltou.
- **Sem a chave:** o armário fica bloqueado ("chave não devolvida") até o admin registrar a troca do segredo.
- **Histórico:** titulares, períodos e chave devolvida ou não.

## Consequências
- **Auditoria:** `devolver_armario` e `desbloquear_armario`.
