---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, laudos, mamografia, qualidade]
---
# ADR-262: Dupla leitura

## Contexto
A mamografia de rastreio pede dupla leitura (dois radiologistas independentes), mas o laudo podia ser liberado com uma leitura só.

## Decisão
- **Procedimento (admin):** marca os que pedem dupla leitura; auditado.
- **Leituras (equipe), no exame realizado e antes do laudo liberado:** radiologista e BI-RADS 0 a 6; a segunda de outro radiologista (409 `LEITOR_REPETIDO`). Concordantes: liberado. Discordantes: uma leitura de consenso (só nesse caso) decide. Só inserção.
- **Liberação do laudo:** 422 `DUPLA_LEITURA_PENDENTE` ou `DUPLA_LEITURA_DISCORDANTE` até as leituras concordarem ou o consenso.
- **Painel:** exames marcados sem laudo liberado, com as leituras e a situação.

## Consequências
- **Migration 210:** `procedures.requires_double_reading`, `report_readings`.
- **API:** `GET /api/v1/double-reading-procedures`, `PUT /api/v1/double-reading-procedures/:id`, `POST /api/v1/appointments/:id/readings`, `GET /api/v1/double-readings?situacao=`.
- **Aba "Dupla leitura"** (SADT).
- e2e 98zzzzzzzzzr.
