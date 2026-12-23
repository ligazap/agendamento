---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, gestao-administrativa, resumo]
---
# ADR-429: Resumo e contador da gestão administrativa

Parte da leva 9 de melhorias (ADR-420 a ADR-429): gestão administrativa. Nada pago nem externo (ADR-006).

## Contexto
O gestor precisa saber o que exige ação sem abrir cada lista.

## Decisão
- **Rota:** `GET /admin-ops/summary` traz documentos vencidos e a vencer, veículos em uso, irregulares e com revisão atrasada, ausentes hoje e ausências dos próximos 7 dias.
- **Contador no menu:** documentos vencidos + veículos irregulares, a cada 10 minutos.
- **Busca geral:** "Frota", "Registrar férias ou folga" e "Documentos regulatórios".

## Consequências
- **Só contagens.**
