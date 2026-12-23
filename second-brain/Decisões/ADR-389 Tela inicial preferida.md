---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, inicio]
---
# ADR-389: Tela inicial preferida

Parte da leva 5 de melhorias de interface (ADR-380 a ADR-389). Nada pago nem externo (ADR-006).

## Contexto
Cada função começa o dia numa tela (a farmácia no estoque, o faturamento nas guias), mas o sistema sempre abria no Meu dia.

## Decisão
- **Escolha:** "Abrir sempre nesta tela" (menu Minha conta ou busca geral) guarda a tela atual no navegador; ao entrar, ela abre primeiro.
- **Desfazer:** usar de novo na mesma tela, ou usar no Meu dia.

## Consequências
- **Sem servidor:** vale por computador.
