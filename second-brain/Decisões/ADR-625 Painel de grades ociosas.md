---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, agenda]
---
# ADR-625: Painel de grades ociosas

## Contexto
A ocupação mostrava tudo junto; faltava uma lista direta de quem está com a agenda vazia para agir.

## Decisão
- `GET /schedule-grid/idle?semanas=`: reaproveita a ocupação (ADR-623) e devolve só os recursos (médico ou equipamento) com situação `ociosa` (abaixo de 40%), do menor para o maior, com horários livres e a primeira vaga.
- Tela "Grades ociosas" com o período (2 a 8 semanas).

## Consequências
- Mesmo limiar da ocupação (ociosa < 40%, lotada ≥ 90%).
