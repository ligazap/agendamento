---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, pessoas, treinamento]
---
# ADR-337: Colaboradores e educação continuada

## Contexto
Educação continuada, saúde ocupacional e acidentes de trabalho precisam de um cadastro único de colaboradores; o de radioproteção (ADR-311) é só da equipe exposta.

## Decisão
- **Colaboradores (admin):** nome único entre os ativos, função, setor e admissão; só desligados.
- **Treinamento (admin):** tema, instrutor, data, carga horária (até 40 h) e presença de colaboradores ativos, uma vez cada.
- **Meta de 20 h em 12 meses:** o painel mostra as horas de cada um (os abaixo da meta primeiro) e a média.

## Consequências
- **Migration 227:** `staff_members` (`regra_so_desativa`), `education_sessions` e `education_attendance` (`so_insercao`).
- **API:** `GET/POST /api/v1/staff-members` (+`/:id/deactivate`), `GET/POST /api/v1/education` (+`/:id/attendance`).
- **Aba "Educação continuada"** (Apoio). e2e 98zzzzzzzzzzzzo.
