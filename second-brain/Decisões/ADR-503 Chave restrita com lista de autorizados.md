---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, chaves, seguranca, apoio]
---
# ADR-503: Chave restrita com lista de autorizados

Parte da leva 17 (ADR-503 a ADR-512): chaves restritas, utilidades e cessação do tabagismo. Nada pago nem externo (ADR-006).

## Contexto
O controle de chaves da rotina do setor (ADR-406) deixava qualquer pessoa retirar qualquer chave, inclusive a da farmácia de psicotrópicos e a do servidor.

## Decisão
- **Restrita:** a chave pode ser marcada como restrita no cadastro (`key_catalog.restricted`).
- **Lista:** o admin inclui e remove quem pode retirar (`POST /routine/keys/:id/holders`, tabela `key_holders`, nome sem diferença de maiúsculas). Chave comum não tem lista (409 `CHAVE_COMUM`).
- **Retirada:** quem não está na lista recebe 403 `NAO_AUTORIZADO`; na restrita os 4 últimos caracteres do documento são obrigatórios (`DOCUMENTO_OBRIGATORIO`).

## Consequências
- **Compatível:** as rotas e as chaves antigas continuam iguais; a chave comum segue sem documento obrigatório.
- **Auditoria:** `autorizado_incluir` e `autorizado_remover`.
- **Migration:** 243.
