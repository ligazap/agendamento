---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, pet-ct]
---
# ADR-237: Glicemia antes do PET-CT

## Contexto
Com a glicose alta, o FDG do PET-CT perde qualidade e o exame pode ser perdido. A medição na chegada não ficava registrada nem barrava o check-in.

## Decisão
- **Limite (admin):** mg/dL de 120 a 300; uma configuração ativa, só desativada. Sem limite, a regra não vale.
- **Marcação do PET-CT:** aviso de que a glicemia é medida na chegada; no diabético (CID E10 a E14 ativo), também a orientação do controle no dia.
- **Medições (equipe):** várias por agendamento, só inserção; vale a última.
- **Check-in do PET-CT:** sem medição → 422 `GLICEMIA_PENDENTE`; a última acima do limite → 422 `GLICEMIA_ALTA`, até a liberação médica (admin: médico e motivo; uma por exame, presa à medição) ou uma nova medição normal.
- **Painel do dia:** os PET-CT com a última glicemia, as medições e a situação.

## Consequências
- **Migration 204:** `pet_glucose_settings`, `pet_glucose_readings` e `pet_glucose_releases` (gatilho `so_insercao`).
- **API:** `GET /api/v1/pet-glucose?data=`, `GET/POST /api/v1/pet-glucose-settings`, `POST /:id/deactivate`, `POST /api/v1/appointments/:id/glucose`, `POST /api/v1/appointments/:id/glucose/release`.
- **Aba "Glicemia do PET-CT"** (Preparo e segurança).
- e2e 98zzzzzzzzs.
