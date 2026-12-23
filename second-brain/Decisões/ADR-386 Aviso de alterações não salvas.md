---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, formularios]
---
# ADR-386: Aviso de alterações não salvas

Parte da leva 5 de melhorias de interface (ADR-380 a ADR-389). Nada pago nem externo (ADR-006).

## Contexto
Fechar a aba ou recarregar com um formulário preenchido perdia o que foi digitado.

## Decisão
- **Aviso:** o navegador pergunta antes de sair se algum formulário da tela tem valor diferente do inicial e não foi enviado.
- **Exceções:** campos de busca e formulários marcados com `data-sem-aviso`.
- **Sem cópia:** nada é guardado; só o aviso.

## Consequências
- **Privacidade:** não grava o texto digitado (que pode ter dado de paciente).
