---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, hemodialise, qualidade]
---
# ADR-318: Água da hemodiálise

## Contexto
A água tratada da hemodiálise precisa de análises periódicas; contaminação por bactérias, endotoxina ou cloro expõe o paciente durante a sessão.

## Decisão
- **Análise (equipe):** por ponto (pós-osmose, loop, máquina), com nível de ação e limite:
  - bactérias: ação 50, limite 100 UFC/mL (mensal);
  - endotoxina: ação 0,125, limite 0,25 EU/mL (mensal);
  - cloro total: limite 0,1 mg/L (diário).
- **Resultado:** conforme, alerta ou reprovado; alerta e reprovado exigem a ação (422 ACAO_OBRIGATORIA). O banco guarda o limite e confere.
- **Painel:** cada análise em dia, vencida ou reprovada.

## Consequências
- **Migration 224:** `dialysis_water_tests` (`so_insercao`).
- **API:** `GET/POST /api/v1/dialysis-water`.
- **Aba "Água da hemodiálise"** (Apoio). Valores a revisar com a nefrologia. e2e 98zzzzzzzzzzzv.
