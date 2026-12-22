---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, enfermagem, farmacia, seguranca-do-paciente]
---
# ADR-327: Aprazamento e checagem da medicação

## Contexto
Os horários das medicações saem da prescrição; a checagem à beira-leito precisa garantir o horário certo, registrar atrasos e omissões e a dupla checagem dos medicamentos de alta vigilância.

## Decisão
- **Prescrição de horário (farmácia, admin):** medicamento, dose, via, intervalo (1 a 24 h), primeiro horário, dias (até 30), quem prescreveu e alta vigilância. Os horários são aprazados a partir do primeiro. Suspensa com o motivo.
- **Checagem:**
  - cada horário uma vez (409);
  - só horários do aprazamento (422);
  - até 60 min antes (422 ANTECIPADO);
  - não administrado exige o motivo;
  - alta vigilância administrada exige a dupla checagem por outro profissional.
- **Painel do dia:** cada horário administrado, não administrado, atrasado (60 min) ou pendente.

## Consequências
- **Migration 225:** `med_orders` (`regra_so_desativa`), `med_administrations` (única por horário).
- **API:**
  - `GET /api/v1/med-schedule`;
  - `POST /api/v1/med-orders` (+`/:id/suspend`, `/:id/administrations`).
- **Aba "Aprazamento da medicação"** (Assistencial). e2e 98zzzzzzzzzzzze.
