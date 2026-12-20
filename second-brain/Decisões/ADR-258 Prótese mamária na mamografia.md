---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, mamografia]
---
# ADR-258: Prótese mamária na mamografia

## Contexto
Mamografia com prótese pede a manobra de Eklund e incidências extras, mas a agenda reservava o tempo padrão e atrasava as pacientes seguintes.

## Decisão
- **Configuração (admin):** minutos extras (5 a 40); uma ativa; só desativada. Sem ela, a regra não vale.
- **Cadastro (equipe):** a paciente com prótese (bilateral, direita ou esquerda); uma ativa; só desativada.
- **Marcação da mamografia:** o mamógrafo fica livre pelos minutos extras depois do exame com prótese, nos dois sentidos (a paciente com prótese não entra colada antes de outra; a seguinte não começa nesses minutos). 409 `PROTESE_SEM_TEMPO`; a busca não oferece esses horários (filtro único da busca).
- **Aviso na marcação** e painel do dia.

## Consequências
- **Migration 209:** `breast_implant_settings`, `patient_breast_implants`.
- **API:** `GET/POST /api/v1/breast-implant-settings` (+`/:id/deactivate`), `GET/POST /api/v1/breast-implant-patients` (+`/:id/deactivate`), `GET /api/v1/breast-implants?data=`.
- **Aba "Prótese mamária"** (Regras da agenda).
- e2e 98zzzzzzzzzn.
