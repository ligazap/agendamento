---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, qualidade, documentos]
---
# ADR-431: Versões com aprovação por outra pessoa

Parte da leva 10 de melhorias (ADR-430 a ADR-439): documentos da qualidade e comissões. Nada pago nem externo (ADR-006).

## Contexto
Quem escreve não deve aprovar o próprio documento (dupla checagem).

## Decisão
- **Ciclo da versão:** rascunho → vigente → obsoleta (ou descartada).
- **Rascunho:** qualquer pessoa da equipe escreve; só quem escreveu, ou o admin, edita ou descarta. Há no máximo um rascunho e uma versão vigente por documento, garantido no banco.
- **Aprovar:** só o admin, e nunca quem escreveu (409 `MESMO_AUTOR`, também verificado pelo banco).
- **Texto igual ao vigente:** não é aprovado (400).

## Consequências
- **Com um só administrador:** os documentos dele precisam ser escritos por outra pessoa da equipe.
- **Auditoria:** `nova_versao_documento`, `editar_rascunho_documento`, `descartar_rascunho_documento` e `aprovar_versao_documento`.
