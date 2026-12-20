---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, preparo]
---
# ADR-236: Suspensão de medicamentos

## Contexto
Alguns remédios precisam ser suspensos antes do exame (ex.: semaglutida antes da sedação, pelo risco de broncoaspiração) ou depois dele (ex.: metformina depois do contraste iodado). O preparo tinha só um texto livre (`preparos.suspend_medications`), sem conferência.

## Decisão
- **Regras por preparo (admin):** remédio, antes ou depois do exame, prazo em horas (1 a 720) e orientação. Só desativadas (gatilho `regra_so_desativa`); uma ativa por preparo, remédio e momento.
- **Marcação:** aviso com as orientações. Com regra "antes" ativa, abre a checagem do agendamento (pendente).
- **Registro (recepção, uma vez):** para cada remédio "antes", se o paciente usa e, se usa, se suspendeu. Resultado: ok ou não suspenso.
- **Check-in:** sem registro → 422 `MEDICAMENTO_SUSPENSAO_PENDENTE`; não suspenso → 422 `MEDICAMENTO_NAO_SUSPENSO`, até a liberação médica (admin: médico e motivo; definitiva).
- **Painel:** checagens abertas (sem registro e não suspensos).

## Consequências
- **Migration 204:** `medication_hold_rules`, `medication_hold_checks` (gatilho: registro uma vez; ok e liberado são finais).
- **API:** `GET/POST /api/v1/medication-hold-rules`, `POST /:id/deactivate`, `GET /api/v1/medication-hold-checks?situacao=`, `POST /api/v1/appointments/:id/medication-hold`, `POST /api/v1/medication-hold-checks/:id/release`.
- **Aba "Suspensão de medicamentos"** (Preparo e segurança).
- A regra vale para os agendamentos marcados depois dela; a checagem não é recriada se a regra mudar.
- e2e 98zzzzzzzzr.
