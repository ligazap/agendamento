---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, check-in, whatsapp, portal]
---
# ADR-168: Pré-check-in

## Contexto
Na chegada, a recepção conferia tudo na hora: dados, convênio, carteirinha, documentos. A fila crescia, e o problema só aparecia com o paciente no balcão.

## Decisão
- **Quando:** nas 72 h antes do atendimento, com o agendamento ativo. Fora disso → 422 `PRECHECK_FORA_DO_PRAZO`.
- **Quem faz:** o paciente pelo bot (telefone do titular ou do responsável) ou pelo portal; a recepção também, por telefone.
- **O que confirma:** dados cadastrais, convênio e carteirinha, documentos (ADR-171), e uma observação livre.
  - Um por agendamento (de novo → 409).
  - Se o agendamento ainda não foi confirmado, o pré-check-in confirma a presença.
- **Pendência:** o que não confere, ou a observação, vira pendência. A recepção revisa antes da chegada; a revisão é final.
- **Painel do dia:** quem fez, com ou sem pendência, e quem não fez.

## Consequências
- **Migration 154:** `prechecks`, com RLS, política e gatilho.
- **API:**
  - `POST /api/v1/appointments/:id/precheck` (bot e equipe);
  - `GET /prechecks?data=` e `POST /prechecks/:id/review`;
  - o campo `pre_checkin` no agendamento.
- **Portal:** formulário "Fazer o pré-check-in" no card do agendamento.
- **Aba "Pré-check-in"** (prefixo `kp`).
- **e2e 98zzzzi.**
