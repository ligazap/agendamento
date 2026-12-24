---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, chaves, seguranca, apoio]
---
# ADR-505: Extravio e reposição de chave

Parte da leva 17 (ADR-503 a ADR-512): chaves restritas, utilidades e cessação do tabagismo. Nada pago nem externo (ADR-006).

## Contexto
Chave perdida era só uma devolução que não acontecia, e a chave seguia no quadro como se existisse.

## Decisão
- **Extravio:** registrado na devolução com o relato obrigatório (`extraviada`, `obs`); a chave fica `extraviada` e não pode ser retirada (409 `CHAVE_EXTRAVIADA`).
- **Reposição:** só o admin (`POST /routine/keys/:id/replace`); a restrita só volta com a fechadura trocada (400 `TROCAR_FECHADURA`), porque a cópia perdida abre a porta.

## Consequências
- **Resumo:** chave extraviada conta na atenção da rotina do setor.
- **Auditoria:** `extravio_chave` e `repor_chave`.
- **Migration:** 243.
