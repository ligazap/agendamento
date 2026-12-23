---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, tour]
---
# ADR-367: Tour de apresentação

Parte da leva 3 de melhorias de interface (ADR-360 a ADR-369). Nada pago nem externo (ADR-006).

## Contexto
Com tantos recursos novos, quem entra pela primeira vez não sabe que existem a busca geral, o Meu dia ou as preferências.

## Decisão
- **Quando aparece:** no primeiro acesso em cada navegador.
- **Passos:** busca geral, Meu dia, menu, preferências, conexão e atalhos. Os que não estão visíveis (no celular, por exemplo) são pulados.
- **Controles:** Pular e Próximo; dá para rever pela busca geral.

## Consequências
- **Novo recurso:** um recurso novo que valha o tour entra em `PASSOS` (`public/recursos.js`).
