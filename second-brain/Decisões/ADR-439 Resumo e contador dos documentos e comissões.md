---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, qualidade, resumo]
---
# ADR-439: Resumo e contador dos documentos e comissões

Parte da leva 10 de melhorias (ADR-430 a ADR-439): documentos da qualidade e comissões. Nada pago nem externo (ADR-006).

## Contexto
Gestor e equipe precisam ver o que exige ação.

## Decisão
- **Rota:** `GET /quality/summary` traz documentos vigentes, para eu ler, revisões vencidas e próximas, rascunhos, atas abertas e encaminhamentos pendentes e atrasados.
- **Contador no menu (por pessoa):** documentos que ainda não li + revisões vencidas + encaminhamentos atrasados, a cada 10 minutos.

## Consequências
- **Só contagens.**
