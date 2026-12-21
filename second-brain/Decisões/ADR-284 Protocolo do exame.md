---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, preparo, laudos]
---
# ADR-284: Protocolo do exame

## Contexto
Na tomografia e na ressonância, o radiologista define o protocolo (contraste, fases, sequências) antes do dia. Sem esse passo, o técnico descobre a dúvida com o paciente na mesa.

## Decisão
- **Regra (admin):** modalidades que exigem o protocolo (PET-CT, tomografia, ressonância, ultrassom, mamografia); uma ativa por modalidade, só desativada.
- **Protocolo:** contraste (sem, com, sem e com), o protocolo, o radiologista e a observação. Registrado com o exame agendado ou confirmado; só inserção, vale o mais recente.
- **Na marcação:** aviso.
- **No check-in:** sem o protocolo → 422 PROTOCOLO_PENDENTE.
- **Fila:** os exames dos próximos dias, os ainda sem protocolo primeiro.

## Consequências
- **Migration 216:** `exam_protocol_rules` (trava `regra_so_desativa`) e `exam_protocols` (trava `so_insercao`).
- **API:** `GET/POST /api/v1/exam-protocol-rules` (+`/:id/deactivate`), `POST /api/v1/appointments/:id/protocol`, `GET /api/v1/exam-protocols?dias=`.
- **Aba "Protocolo do exame"** (preparo). e2e 98zzzzzzzzzzn.
