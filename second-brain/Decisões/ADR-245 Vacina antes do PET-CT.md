---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, medicina-nuclear]
---
# ADR-245: Vacina antes do PET-CT

## Contexto
A vacina recente (influenza, covid, entre outras) ativa os linfonodos da axila e do pescoço e pode parecer doença no PET-CT. O médico nuclear precisa saber, e o radiofármaco deve ir no braço oposto ao da vacina.

## Decisão
- **Configuração (admin):** janela de 3 a 90 dias antes do exame; uma ativa; só desativada. Sem ela, a regra não vale.
- **Marcação do PET-CT:** aviso com as vacinas da janela (registro de imunização, ADR do módulo de imunização): nome, data e local.
- **Check-in do PET-CT com vacina na janela:** 422 `VACINA_RECENTE_PENDENTE` até a equipe registrar a ciência com o braço da injeção (uma vez por exame, só inserção; guarda a lista de vacinas do momento).
- **Painel do dia:** os PET-CT com vacina recente e a ciência.

## Consequências
- **Migration 206:** `pet_vaccine_settings`, `pet_vaccine_acks`.
- **API:** `GET/POST /api/v1/pet-vaccine-settings` (+`/:id/deactivate`), `POST /api/v1/appointments/:id/pet-vaccine`, `GET /api/v1/pet-vaccine?data=`.
- **Aba "Vacina antes do PET-CT"** (Preparo e segurança).
- e2e 98zzzzzzzzza.
