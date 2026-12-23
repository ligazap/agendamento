---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, foco]
---
# ADR-376: Modo foco

Parte da leva 4 de melhorias de interface (ADR-370 a ADR-379). Nada pago nem externo (ADR-006).

## Contexto
Em monitores pequenos o menu lateral ocupava espaço de tabelas largas, como o mapa cirúrgico e o faturamento.

## Decisão
- **Ativar:** Alt+M, o menu Minha conta ou a busca geral escondem o menu lateral.
- **Voltar:** um botão flutuante "Mostrar menu".
- **Guardado:** a escolha fica no navegador.

## Consequências
- **Sem servidor:** só CSS e JS.
