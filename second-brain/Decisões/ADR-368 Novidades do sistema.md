---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, novidades]
---
# ADR-368: Novidades do sistema

Parte da leva 3 de melhorias de interface (ADR-360 a ADR-369). Nada pago nem externo (ADR-006).

## Contexto
As melhorias chegavam sem aviso; a equipe não sabia o que tinha mudado.

## Decisão
- **Botão:** "Novidades" no rodapé do menu, com um ponto enquanto houver versão não vista.
- **Conteúdo:** a lista fica em `NOVIDADES` (`public/recursos.js`), em linguagem de quem usa.
- **Busca geral:** também abre as novidades.

## Consequências
- **Entregas:** cada entrega para a equipe acrescenta um item no topo da lista.
