---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, agenda, tomografia, seguranca]
---
# ADR-264: Bário antes da TC

## Contexto
O contraste de bário (esofagograma, trânsito intestinal, enema opaco) fica dias no intestino e gera artefato na tomografia e no ultrassom de abdome. A agenda marcava a TC no dia seguinte ao exame com bário, e o exame precisava ser repetido.

## Decisão
- **Procedimentos (admin):** marca os exames que usam bário.
- **Configuração (admin):** dias de espera (1 a 10) e as modalidades afetadas (tomografia, ultrassom, ressonância); uma ativa, só desativada. Sem ela, a regra não vale.
- **Na marcação:** exame afetado menos de N dias depois do exame com bário → 409 `BARIO_RECENTE` com a data liberada; exame com bário menos de N dias antes de um exame afetado já marcado → 409 `BARIO_ANTES_DO_EXAME` (o exame afetado vem antes). A busca não oferece esses horários (filtro único da busca). Aviso na marcação do exame com bário.
- **Painel:** exames com bário (dos últimos N dias e dos próximos 30), a data liberada e os exames afetados já marcados na espera.

## Consequências
- **Migration 211:** `procedures.uses_barium` e `barium_settings`.
- **API:** `GET/POST /api/v1/barium-settings` (+`/:id/deactivate`), `PUT /api/v1/barium-procedures/:id`, `GET /api/v1/barium`.
- **Aba "Bário antes da TC"** (Preparo e confirmação).
- e2e 98zzzzzzzzzt.
