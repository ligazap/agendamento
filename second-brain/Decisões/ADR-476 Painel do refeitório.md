---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, refeitorio]
---
# ADR-476: Painel do refeitório

Parte da leva 14 de melhorias (ADR-470 a ADR-479): voluntariado, refeitório da equipe e empréstimo de itens. Nada pago nem externo (ADR-006).

## Contexto
A cozinha precisa saber quantas refeições preparar.

## Decisão
- **Painel:** `GET /support/meals` traz, por refeição, as servidas e os convidados, e a previsão (média do mesmo dia da semana nas 4 semanas anteriores).
- **Também:** contagem por setor e as últimas 15 refeições.
- **Tela:** destaca a refeição servida agora.

## Consequências
- **Só leitura.**
