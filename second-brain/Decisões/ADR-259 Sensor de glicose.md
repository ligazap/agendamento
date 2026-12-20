---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, diabetes, seguranca]
---
# ADR-259: Sensor de glicose

## Contexto
Sensores contínuos de glicose e bombas de insulina se danificam na ressonância, na tomografia e no PET-CT, e o paciente chegava sem saber que precisava retirar nem trazer um reserva.

## Decisão
- **Cadastro (equipe):** sensor, bomba ou os dois; um ativo por paciente; só desativado.
- **Ressonância, tomografia e PET-CT:** aviso na marcação para retirar e trazer o reserva (a bomba com a orientação do endocrinologista).
- **Check-in:** 422 `SENSOR_GLICOSE_PENDENTE` até a conferência (retirado, não usa hoje ou mantido com liberação médica). Na ressonância, mantido não vale (422 `SENSOR_NA_RM`). Uma por exame; imutável.
- **Painel do dia.**

## Consequências
- **Migration 209:** `patient_glucose_devices`, `glucose_device_checks`.
- **API:** `GET/POST /api/v1/glucose-device-patients` (+`/:id/deactivate`), `POST /api/v1/appointments/:id/glucose-device`, `GET /api/v1/glucose-devices?data=`.
- **Aba "Sensor de glicose"** (Preparo e confirmação).
- e2e 98zzzzzzzzzo.
