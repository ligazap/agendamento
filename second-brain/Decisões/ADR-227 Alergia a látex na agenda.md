---
tipo: decisao
status: aceita
data: 2026-12-19
projeto: "[[LigaSystem]]"
tags: [adr, agenda, prontuario, seguranca]
---
# ADR-227: Alergia a látex na agenda

## Contexto
O paciente alérgico a látex deve ser atendido numa sala que ainda não recebeu ninguém no dia (sem partículas de látex no ar nem nas superfícies). O prontuário já registra a alergia (categoria látex), mas a agenda não a usava.

## Decisão
- **Fonte:** a alergia ativa do prontuário (`patient_allergies`, categoria `latex`).
- **Primeiro horário:** em consultório, sala de exame e sala cirúrgica, o alérgico é o primeiro atendimento ativo da sala no dia (`LATEX_EXIGE_PRIMEIRO_HORARIO`).
- **Sala reservada:** antes dele, a sala não recebe outro paciente no mesmo dia (`SALA_RESERVADA_LATEX`).
- **Com precaução de contato ao mesmo tempo** ([[ADR-215 Precaução de contato na agenda]]), escolha do Rauan: em consultório e sala de exame, só numa sala de isolamento, onde a precaução não pede o último horário, no primeiro horário do dia (`LATEX_PRECAUCAO_EXIGE_ISOLAMENTO`). Sem sala de isolamento, a busca não oferece horário e a recepção combina com a equipe.
- **Busca:** as mesmas regras (como a [[ADR-217 Busca sem conflito de precaução]]).
- **Painel do dia:** alérgicos, sala, quem veio antes e a precaução.

## Consequências
- **Migration 201:** só um índice parcial das alergias a látex ativas.
- **API:** `GET /api/v1/latex-appointments?data=`.
- **Aba "Látex na agenda"** (Regras da agenda).
- e2e 98zzzzzzzzi.
