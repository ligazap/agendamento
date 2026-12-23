---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, colunas]
---
# ADR-366: Colunas visíveis e cabeçalho fixo

Parte da leva 3 de melhorias de interface (ADR-360 a ADR-369). Nada pago nem externo (ADR-006).

## Contexto
Algumas tabelas têm colunas demais para monitores pequenos, e ao rolar listas longas o cabeçalho sumia.

## Decisão
- **Colunas:** as tabelas inteligentes (ADR-350) com 3 colunas ou mais ganham o botão "Colunas" para ocultar e mostrar cada uma.
- **Guardado:** a escolha fica no navegador, por tela e conjunto de títulos.
- **Mínimo:** sempre fica ao menos uma coluna.
- **CSV:** sai sem as colunas ocultas.
- **Cabeçalho fixo:** o título da tabela fica no topo ao rolar.

## Consequências
- **Tela nova:** ganha o recurso sem código.
