---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, servicos-internos, resumo]
---
# ADR-419: Resumo e contador dos serviços internos

Parte da leva 8 de melhorias (ADR-410 a ADR-419): serviços internos entre setores. Nada pago nem externo (ADR-006).

## Contexto
O responsável precisa ver o que está pendente sem abrir cada lista.

## Decisão
- **Rota:** `GET /internal/summary` traz as reservas de hoje e as minhas, os chamados abertos e fora do prazo, os chamados para avaliar e os malotes a receber e atrasados.
- **Contador no menu:** chamados fora do prazo + malotes atrasados, a cada 5 minutos.
- **Busca geral:** ganha "Abrir chamado interno", "Reservar sala ou equipamento" e "Malote".

## Consequências
- **Só contagens.**
