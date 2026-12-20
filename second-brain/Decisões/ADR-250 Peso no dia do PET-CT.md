---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, medicina-nuclear]
---
# ADR-250: Peso no dia do PET-CT

## Contexto
A dose do FDG e o SUV do laudo usam o peso e a altura do dia. O paciente oncológico perde ou ganha peso rápido, e o peso informado ficava desatualizado.

## Decisão
- **Configuração (admin):** variação que alerta (3% a 30%); uma ativa; só desativada.
- **Check-in do PET-CT:** sem a medida → 422 `PESO_PET_PENDENTE`.
- **Medida (equipe), uma por exame, só inserção:** peso e altura; guarda o peso conhecido antes (ADR-231) e a variação; devolve o IMC e o alerta para o médico nuclear quando a variação passa do limite.
- **A medida entra no peso mais recente do paciente** usado no limite da mesa (ADR-231).
- **Painel do dia.**

## Consequências
- **Migration 207:** `pet_weight_settings`, `pet_weight_measurements`.
- **API:** `GET/POST /api/v1/pet-weight-settings` (+`/:id/deactivate`), `POST /api/v1/appointments/:id/pet-weight`, `GET /api/v1/pet-weight?data=`.
- **Aba "Peso no dia do PET-CT"** (Preparo e segurança).
- e2e 98zzzzzzzzzf.
