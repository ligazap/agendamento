---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, teclado]
---
# ADR-355: Atalhos de teclado

Parte da leva 2 de melhorias de interface (ADR-350 a ADR-359), que continua o [[ADR-349 Padrão visual das telas, Meu dia, favoritos e tema escuro|ADR-349]]. Nada pago nem externo (ADR-006).

## Contexto
Recepção e faturamento usam muito o teclado, e não havia atalhos.

## Decisão
- **Ctrl+K:** busca geral.
- **/:** filtra a tabela da tela ou busca uma tela no menu.
- **Alt+I, Alt+A e Alt+P:** início, agenda e pacientes.
- **Alt+B:** bloqueia a tela.
- **?:** lista os atalhos.
- **Esc:** fecha a janela ou a busca.

Os atalhos de uma tecla só valem fora de campos de texto.

## Consequências
- **Ajuda:** a lista fica em `ATALHOS` (`public/paleta.js`) e aparece com `?`.
