---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, ressonancia, seguranca]
---
# ADR-263: Marcapasso na RM

## Contexto
Paciente com marcapasso ou CDI RM-condicional pode fazer a ressonância, mas só com a cardiologia presente para programar o dispositivo antes e depois. A agenda marcava em qualquer horário.

## Decisão
- **Cadastro (equipe):** dispositivo (marcapasso, CDI, ressincronizador) e modelo; um ativo por paciente; só desativado.
- **Períodos da cardiologia (admin):** responsável, início, fim e capacidade; sem sobreposição; só cancelados, e só sem exames.
- **Ressonância do paciente marcado:** só com início num período ativo com vaga (422 `MARCAPASSO_SEM_CARDIOLOGIA`; 409 `MARCAPASSO_LOTADO`); a busca não oferece outro horário (filtro único da busca). Aviso na marcação.
- **Painel do dia:** os períodos com a ocupação e os exames.

## Consequências
- **Migration 210:** `patient_cardiac_devices`, `cardiac_device_sessions` e a função `periodo_so_cancela`.
- **API:** `GET/POST /api/v1/cardiac-device-patients` (+`/:id/deactivate`), `POST /api/v1/cardiac-device-sessions` (+`/:id/cancel`), `GET /api/v1/cardiac-devices?data=`.
- **Aba "Marcapasso na RM"** (Preparo e confirmação).
- e2e 98zzzzzzzzzs.
