---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, medicina-nuclear, capacidade]
---
# ADR-255: Sala de captação do PET

## Contexto
Depois da injeção do FDG, o paciente repousa numa poltrona da sala de captação. A agenda olhava só o tomógrafo e marcava mais pacientes em repouso simultâneo do que poltronas.

## Decisão
- **Configuração (admin):** poltronas (1 a 20) e minutos de repouso (30 a 120); uma ativa; só desativada. Sem ela, a regra não vale.
- **Ocupação:** cada PET-CT ativo ocupa uma poltrona de [início, início + repouso).
- **PET-CT que passaria das poltronas:** 409 `CAPTACAO_LOTADA`; a busca não oferece esses horários (filtro único da busca).
- **Painel do dia:** os PET-CT, o pico de poltronas e se lotou.

## Consequências
- **Migration 208:** `pet_uptake_settings`.
- **API:** `GET/POST /api/v1/pet-uptake-settings` (+`/:id/deactivate`), `GET /api/v1/pet-uptake?data=`.
- **Aba "Sala de captação do PET"** (Regras da agenda).
- e2e 98zzzzzzzzzk.
