---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, resumo]
---
# ADR-479: Resumo e contador de voluntariado, refeitório e empréstimos

Parte da leva 14 de melhorias (ADR-470 a ADR-479): voluntariado, refeitório da equipe e empréstimo de itens. Nada pago nem externo (ADR-006).

## Contexto
A recepção precisa ver de relance o que exige ação.

## Decisão
- **Rota:** `GET /support/summary` traz voluntários ativos, termos vencidos e a vencer, turnos hoje, vagas nos próximos 7 dias, refeições hoje, empréstimos abertos e atrasados, itens em manutenção.
- **Contador no menu:** empréstimos atrasados + termos vencidos, a cada 15 minutos.
- **Busca geral:** "Refeitório", "Voluntários e escala de turnos" e "Emprestar cadeira de rodas ou item".

## Consequências
- **Só contagens.**
