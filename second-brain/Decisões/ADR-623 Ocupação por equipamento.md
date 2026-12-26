---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, agenda]
---
# ADR-623: Ocupação por equipamento

## Contexto
O painel de ocupação (ADR-614) via só médicos; as grades de equipamento (ADR-618) ficavam de fora.

## Decisão
- `ocupacao` passa a agrupar por **recurso** (médico ou equipamento): vagas x marcados por `professional_id` ou `equipment_id`, bloqueios por profissional, sala ou equipamento. A resposta ganha `equipamentos[]` ao lado de `profissionais[]` (cada item com `tipo`); o resumo soma os dois.
- A tela de grade mostra uma tabela extra de equipamentos; o filtro aceita o equipamento.

## Consequências
- Compatível: `profissionais[]` segue igual. O endpoint `/schedule-grid/occupancy` aceita `equipamento_id`.
