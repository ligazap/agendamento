---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, contraste, seguranca]
---
# ADR-288: Reação ao contraste

## Contexto
A alergia a contraste (ADR-228) só protege quem já tem a alergia no prontuário. A reação que acontece no exame precisava ser registrada no próprio exame, virar alergia para as próximas marcações e entrar no indicador de reações por mil exames.

## Decisão
- **Registro (exame em atendimento ou realizado):** contraste, gravidade, sintomas, tratamento (obrigatório na moderada e na grave), desfecho e médico. Um por exame; só inserção.
- **Alergia:** sem alergia ativa ao mesmo contraste, cria a alergia a contraste no prontuário (auditada). A próxima marcação com contraste já pede a pré-medicação.
- **Painel do período:**
  - reações por gravidade e contraste;
  - exames com contraste (pela baixa do contraste no exame realizado);
  - a taxa por mil exames.

## Consequências
- **Migration 217:** `contrast_reactions` (trava `so_insercao`, ligada à `patient_allergies`).
- **API:** `POST /api/v1/appointments/:id/contrast-reaction`, `GET /api/v1/contrast-reactions?dias=`.
- **Aba "Reação ao contraste"** (SADT). e2e 98zzzzzzzzzzt.
