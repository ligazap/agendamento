---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, engajamento, resumo]
---
# ADR-449: Resumo e contador de engajamento

Parte da leva 11 de melhorias (ADR-440 a ADR-449): engajamento da equipe. Nada pago nem externo (ADR-006).

## Contexto
Lembrar a equipe de responder a pesquisa e o admin de avaliar ideias.

## Decisão
- **Rota:** `GET /engagement/summary` traz a pesquisa para responder, ideias em aberto e novas, implantadas em 90 dias e reconhecimentos da semana.
- **Contador no menu:** pesquisa aberta ainda não respondida (e, para o admin, ideias novas), a cada 15 minutos.
- **Busca geral:** "Enviar ideia de melhoria", "Reconhecer um colega" e "Pesquisa de clima".

## Consequências
- **Só contagens.**
