---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, rotina, chaves]
---
# ADR-406: Controle de chaves

Parte da leva 7 de melhorias (ADR-400 a ADR-409): rotina administrativa do setor. Nada pago nem externo (ADR-006).

## Contexto
As chaves de salas, almoxarifado e arquivo eram emprestadas sem registro.

## Decisão
- **Catálogo:** o admin cadastra as chaves (`POST /routine/keys`).
- **Retirada e devolução:** a equipe registra a retirada com o nome de quem levou e a devolução (`/take`, `/return`).
- **Uma por vez:** uma retirada aberta por chave (índice único parcial). Retirar sem devolver → 409.
- **Histórico:** as últimas 30 retiradas.
- **Tabelas** `key_catalog` e `key_loans`.

## Consequências
- **Auditoria:** `criar_chave`, `retirar_chave` e `devolver_chave`.
