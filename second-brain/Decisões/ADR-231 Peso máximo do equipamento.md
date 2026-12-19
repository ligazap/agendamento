---
tipo: decisao
status: aceita
data: 2026-12-19
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, equipamento]
---
# ADR-231: Peso máximo do equipamento

## Contexto
A mesa do tomógrafo, da ressonância e de outros equipamentos tem um limite de peso. Paciente acima dele só descobria no dia do exame.

## Decisão
- **Limite:** `equipments.max_weight_kg` (30 a 400 kg), definido pelo admin; vazio = sem limite.
- **Peso do paciente:** o mais recente entre o informado (`patients_data.weight_kg`), a avaliação nutricional, os sinais vitais e a prescrição de quimioterapia.
- **Busca:** não oferece o equipamento a quem pesa mais que o limite (no filtro único da [[ADR-217 Busca sem conflito de precaução]]).
- **Marcação:** acima do limite → 422 `PESO_ACIMA_DO_EQUIPAMENTO`; sem peso conhecido → aviso para confirmar.

## Consequências
- **Migration 202:** colunas novas e índices para achar o último peso.
- **API:** `GET /api/v1/equipment-weight-limits`, `POST /api/v1/equipment-weight-limits/:id` (admin), `GET` e `POST /api/v1/patients/:id/weight`.
- **Aba "Peso máximo do equipamento"** (Regras da agenda).
- e2e 98zzzzzzzzm.
