---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, infraestrutura, seguranca, pessoas]
---
# ADR-342: Extintores e brigada de incêndio

## Contexto
O Corpo de Bombeiros exige a manutenção dos extintores (NBR 12962), a brigada treinada (NBR 14276) e o simulado de abandono.

## Decisão
- **Extintores (admin):** código, local, agente e capacidade; só desativados.
- **Serviços:** inspeção mensal (lacre, manômetro, sinalização e acesso; falha exige a providência), recarga anual e teste hidrostático a cada 5 anos.
- **Brigada:** treinamento por colaborador (ADR-337), de 4 a 40 h, válido por 1 ano; simulado anual com participantes, tempo de evacuação e achados.
- **Painel:** rotinas de cada extintor, brigadistas em dia ou vencidos e o último simulado.

## Consequências
- **Migration 228:** `fire_extinguishers` (`regra_so_desativa`), `extinguisher_services`, `brigade_trainings` e `fire_drills` (`so_insercao`).
- **API:** `GET /api/v1/fire-safety`, `POST /api/v1/extinguishers` (+`/:id/deactivate`, `/:id/services`), `POST /api/v1/brigade-trainings`, `POST /api/v1/fire-drills`.
- **Aba "Extintores e brigada"** (Apoio). e2e 98zzzzzzzzzzzzt.
