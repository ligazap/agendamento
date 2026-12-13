---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, cancelamento, relatorio]
---
# ADR-164: Motivos de cancelamento

## Contexto
O motivo do cancelamento era só texto livre. Não dava para saber por que a agenda perde horários, nem separar o que é do paciente, do hospital ou do convênio.

## Decisão
- **Lista padronizada:**
  - motivos com código, nome e categoria (paciente, hospital, clínico, convênio, outro);
  - o administrador cria, desativa (final) ou carrega a lista padrão de 12 motivos.
- **No cancelamento:**
  - informe `motivo_id` (padronizado), `motivo` (texto) ou os dois;
  - com só o `motivo_id`, o nome do motivo vira o texto;
  - motivo inexistente ou inativo → 422 `MOTIVO_INVALIDO`.
- **Gravado no agendamento:** o motivo padronizado, a hora e o canal do cancelamento (recepção, WhatsApp, portal, sistema).
- **Relatório** (recepção, faturamento, administrador), por período:
  - por motivo, categoria e canal;
  - por antecedência: menos de 24 h, 1 a 3 dias, 3 a 7 dias, mais de 7 dias;
  - e quantos ficaram sem motivo padronizado.

## Consequências
- **Migration 150:** `cancellation_reasons`, com RLS, política e gatilho; e, em `appointments`, `cancel_reason_id`, `canceled_at` e `cancel_channel`.
- **API:**
  - `GET /api/v1/cancellation-reasons` e `/report`;
  - `POST /cancellation-reasons`, `/defaults` e `/:id/deactivate` (administrador);
  - `motivo_id` em `PATCH /appointments/:id/cancel`.
- **Aba "Motivos de cancelamento"** (prefixo `kc`); o diálogo de cancelamento da agenda oferece a lista.
- **e2e 98zzzze.**
