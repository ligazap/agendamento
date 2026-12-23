---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, resumo]
---
# ADR-490: Resumo e contador de terceiros, obras e capelania

Parte da leva 15 de melhorias (ADR-481 a ADR-490): prestadores terceirizados, obras com avaliação de risco de infecção (ICRA) e capelania. Nada pago nem externo (ADR-006). Migration 240.

## Contexto
A recepção e a CCIH precisam ver de relance o que exige ação.

## Decisão
- **Rota:** `GET /site-ops/summary` traz terceiros dentro, documentos vencidos e a vencer, contratos a vencer, obras em andamento, suspensas, aguardando a CCIH e sem inspeção hoje, pedidos da capelania abertos e atrasados.
- **Contador no menu:** obras suspensas + capelania atrasada + terceiros com documento vencido, a cada 15 minutos.
- **Tela:** "Terceiros, obras e capelania" (`data-tab="terceiros"`) em Apoio › Serviços internos.
- **Busca geral:** "Portaria: entrada de terceirizado", "Obras: nova obra com avaliação de risco (ICRA)" e "Pedir visita da capelania".

## Consequências
- Só contagens.
