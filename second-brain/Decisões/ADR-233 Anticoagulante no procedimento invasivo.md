---
tipo: decisao
status: aceita
data: 2026-12-19
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, procedimento]
---
# ADR-233: Anticoagulante no procedimento invasivo

## Contexto
Biópsia, punção e cirurgia em paciente anticoagulado sem suspensão orientada é causa de sangramento e de procedimento cancelado na hora. A pergunta era verbal e o INR, quando pedido, não era conferido no check-in.

## Decisão
- **Procedimentos com risco de sangramento:** o admin marca (`procedures.bleeding_risk`).
- **Na marcação:** abre a checagem pendente e devolve um aviso.
- **Registro, uma vez (recepção):** não usa, ou usa com a classe (varfarina, anticoagulante oral direto, heparina, antiagregante, outro), o medicamento, a última dose (antes do dia do procedimento: `SUSPENSAO_INVALIDA`) e o médico que orientou.
- **Check-in:** sem registro → 422 `ANTICOAGULANTE_PENDENTE`. Na varfarina, exige o INR de até 1,5 liberado no laboratório nos 7 dias antes (`INR_PENDENTE`, com o valor quando alto).
- **Liberação médica** (admin: médico e motivo; definitiva) dispensa as exigências.
- **Catálogo do laboratório:** o INR (coagulograma) entra no catálogo padrão.

## Consequências
- **Migration 203:** `procedures.bleeding_risk` e `anticoagulation_checks` (gatilho: registro uma vez, liberação definitiva).
- **API:** `GET /api/v1/anticoagulation-checks`, `POST /api/v1/appointments/:id/anticoagulation`, `POST /api/v1/anticoagulation-checks/:id/release` (admin), `GET` e `POST /api/v1/bleeding-risk-procedures[/:id]`.
- **Aba "Anticoagulante no procedimento".**
- Limites de INR e de dias fixos no código (1,5 e 7); se um cliente pedir, viram configuração.
- e2e 98zzzzzzzzo.
