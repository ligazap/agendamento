---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, carregamento]
---
# ADR-375: Barra de carregamento e aviso de lentidão

Parte da leva 4 de melhorias de interface (ADR-370 a ADR-379). Nada pago nem externo (ADR-006).

## Contexto
Em conexões lentas a pessoa clicava de novo achando que nada tinha acontecido.

## Decisão
- **Eventos:** o `api()` do app avisa o início e o fim de cada chamada.
- **Barra:** fina e animada no topo enquanto há chamadas em andamento.
- **Lentidão:** com mais de 4 s aparece "O servidor está demorando a responder…".

## Consequências
- **Sem servidor:** os mesmos eventos alimentam o aviso de sessão (ADR-373).
