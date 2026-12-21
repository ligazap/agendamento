---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, laudos, qualidade]
---
# ADR-279: Revisão por pares

## Contexto
A dupla leitura (ADR-262) vale antes da liberação, para exames escolhidos. Os programas de qualidade da radiologia pedem também a revisão por amostra dos laudos já liberados, com a taxa de discordância por médico.

## Decisão
- **Configuração (admin):** amostra (1 a 20% dos laudos liberados) e a meta de discordância (0,5 a 30%); uma ativa, só desativada.
- **Amostra estável:** o laudo entra pelo hash do exame; nada é sorteado nem guardado.
- **Revisão por outro radiologista:**
  - nota 1 (concorda), 2 (discordância menor) ou 3 (discordância significativa), com comentário nas notas 2 e 3;
  - uma revisão por laudo; quem laudou não revisa (422 MESMO_MEDICO);
  - só inserção.
- **Painel do período:** por radiologista as revisões, as notas e a taxa de discordância (acima da meta em destaque), e as discordâncias recentes.

## Consequências
- **Migration 214:** `peer_review_settings` (trava `regra_so_desativa`) e `peer_reviews` (trava `so_insercao`).
- **API:** `GET/POST /api/v1/peer-review-settings` (+`/:id/deactivate`), `GET /api/v1/peer-reviews/sample?dias=`, `POST /api/v1/reports/:id/peer-review`, `GET /api/v1/peer-reviews?dias=`.
- **Aba "Revisão por pares"** (SADT).
- e2e 98zzzzzzzzzzi.
