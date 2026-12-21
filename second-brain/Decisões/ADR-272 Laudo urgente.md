---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, laudos]
---
# ADR-272: Laudo urgente

## Contexto
O prazo do laudo era só em dias úteis por modalidade (ADR de laudos). O exame do paciente internado, do pronto atendimento ou do pré-operatório precisa do laudo em horas, e a fila não distinguia esses exames.

## Decisão
- **Marcar como urgente (equipe):** motivo (internado 24 h, pronto atendimento 4 h, suspeita grave 24 h, pré-operatório 48 h, outro com a observação) e o prazo em horas (1 a 72; padrão pelo motivo). O prazo conta do fim do exame, ou da marcação se o exame já terminou. Uma urgência ativa por exame; só cancelada, com o motivo na auditoria. Laudo já liberado → 409.
- **Fila de laudos:** o urgente vem primeiro (pelo prazo em horas), com `urgencia { motivo, horas, prazo_em, atrasado }`.
- **Painel:** urgentes abertos (aguardando exame, pendente, em laudo), atrasados em destaque, e os liberados nos últimos 7 dias, dentro ou fora do prazo.

## Consequências
- **Migration 213:** `report_urgencies` (trava `periodo_so_cancela`).
- **API:** `POST /api/v1/appointments/:id/report-urgency`, `POST /api/v1/report-urgencies/:id/cancel`, `GET /api/v1/report-urgencies`.
- **Aba "Laudo urgente"** (SADT).
- e2e 98zzzzzzzzzzb.
