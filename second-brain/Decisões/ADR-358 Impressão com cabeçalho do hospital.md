---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, impressao]
---
# ADR-358: Impressão com cabeçalho do hospital

Parte da leva 2 de melhorias de interface (ADR-350 a ADR-359), que continua o [[ADR-349 Padrão visual das telas, Meu dia, favoritos e tema escuro|ADR-349]]. Nada pago nem externo (ADR-006).

## Contexto
Imprimir uma tela saía com menu, botões e cores de tela, e sem dizer quem imprimiu.

## Decisão
Cada tela ganha o botão "Imprimir" no cabeçalho, e a busca geral tem a mesma ação.
- **O que sai:** o nome do hospital, a tela, quem imprimiu, a data e a hora, e o aviso "documento interno, contém dados protegidos pela LGPD".
- **O que fica de fora:** menu, filtros, botões e avisos.
- **Formato:** sempre tema claro, com as linhas da tabela inteiras.

## Consequências
- **Documentos médicos:** atestado, receita e afins seguem com a impressão própria, de texto congelado e código de verificação.
