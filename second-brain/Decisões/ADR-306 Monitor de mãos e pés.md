---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, radioprotecao, medicina-nuclear]
---
# ADR-306: Monitor de mãos e pés

## Contexto
Quem sai da sala quente passa pelo monitor de mãos e pés. Contaminação detectada impede a saída até a descontaminação e uma leitura limpa.

## Decisão
- **Leitura (equipe):** pessoa, radiação de fundo e contagens de mãos e pés (cps). Só inserção.
- **Contaminação:** mãos ou pés acima de 2 vezes o fundo (o banco confere). A resposta traz o alerta com o local.
- **Descontaminação:** com a leitura anterior contaminada (últimas 24 horas), a próxima exige a descontaminação feita (422 DESCONTAMINACAO_OBRIGATORIA) até uma leitura limpa.
- **Painel:** leituras do período e as pessoas aguardando descontaminação.

## Consequências
- **Migration 221:** `hand_foot_checks` (trava `so_insercao`).
- **API:**
  - `GET/POST /api/v1/hand-foot-checks`.
- **Aba "Monitor de mãos e pés"** (SADT). e2e 98zzzzzzzzzzzj.
