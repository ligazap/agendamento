---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, anestesia]
---
# ADR-238: Sedação no exame

## Contexto
Exames com sedação (criança, claustrofobia) só podem ser feitos quando há anestesista escalado. A agenda oferecia qualquer horário do equipamento.

## Decisão
- **Exames com sedação (admin):** `procedures.requires_sedation`, só para exames.
- **Períodos de sedação (admin):** dia, início, fim (até 14 h), anestesista ativo (`kind = 'anestesista'`) e quantos exames sedados cabem. Sem sobreposição para o mesmo anestesista. O período só é cancelado, e só sem exames marcados (409 `SESSAO_COM_AGENDAMENTOS`).
- **Marcação:** o início do exame sedado tem de cair num período ativo com vaga: senão 422 `SEDACAO_SEM_ANESTESISTA` ou 409 `SEDACAO_LOTADA`, em todos os canais.
- **Busca:** não oferece horário fora de período com vaga (filtro único da busca, que passa a receber o procedimento).
- **Painel do dia:** períodos com a ocupação e os exames.

## Consequências
- **Migration 204:** `procedures.requires_sedation` e `sedation_sessions` (gatilho: só cancela).
- **API:** `GET /api/v1/sedation-sessions?data=`, `POST /api/v1/sedation-sessions`, `POST /:id/cancel`, `GET /api/v1/sedation-procedures`, `PUT /api/v1/sedation-procedures/:id`.
- **Aba "Sedação no exame"** (Regras da agenda).
- A vaga conta os exames sedados ativos que começam no período, de qualquer sala.
- e2e 98zzzzzzzzt.
