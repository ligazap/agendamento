---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, engajamento, clima]
---
# ADR-448: Cálculo do eNPS e das médias

Parte da leva 11 de melhorias (ADR-440 a ADR-449): engajamento da equipe. Nada pago nem externo (ADR-006).

## Contexto
Os indicadores precisam seguir o padrão de mercado para serem comparáveis.

## Decisão
- **eNPS:** % de promotores (9 e 10) − % de detratores (0 a 6), de −100 a 100.
- **Médias:** média de cada afirmação, com uma casa decimal.
- **Tela:** mostra o eNPS em destaque e as médias em barras.

## Consequências
- **Cálculo no servidor**, a partir das respostas da pesquisa.
