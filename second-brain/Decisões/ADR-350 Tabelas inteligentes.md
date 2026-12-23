---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, tabelas]
---
# ADR-350: Tabelas inteligentes

Parte da leva 2 de melhorias de interface (ADR-350 a ADR-359), que continua o [[ADR-349 Padrão visual das telas, Meu dia, favoritos e tema escuro|ADR-349]]. Nada pago nem externo (ADR-006).

## Contexto
As tabelas das telas mostravam tudo de uma vez, sem ordenar, filtrar nem levar os dados para uma planilha. Fazer isso tela a tela seria refazer cerca de 300 telas.

## Decisão
`public/tabelas.js` observa o `<main>` e melhora toda tabela com duas linhas ou mais, inclusive as desenhadas depois:
- **Ordenar:** clique no título da coluna, também pelo teclado. Entende número, data (dd/mm/aaaa), hora e texto.
- **Filtrar:** um campo que filtra ao digitar, sem acento e sem diferença de maiúsculas, com a contagem "N de M linha(s)".
- **Exportar CSV:** baixa só o que está na tela, com `;` e BOM para abrir no Excel ou no LibreOffice, sem a coluna de botões.
- **Fora:** tabelas em janelas e a grade da agenda.

## Consequências
- **Tela nova:** ganha tudo sem código.
- **Dados no CSV:** só o que a pessoa já vê na tela; a permissão de cada dado continua sendo do servidor.
