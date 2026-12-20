---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, triagem, ligazap]
---
# ADR-239: Sintomas respiratórios

## Contexto
Paciente com febre ou tosse na sala de espera expõe os pacientes oncológicos imunossuprimidos. A pergunta era feita só de boca na recepção.

## Decisão
- **Triagem (bot, portal ou recepção), uma vez por agendamento:** febre, tosse, coriza ou dor de garganta, falta de ar, contato com caso confirmado. Nenhum = sem sintomas. O bot confere a posse (telefone ou CPF) e recebe a mensagem para a conversa.
- **Conduta (equipe), uma vez, só para o sintomático:** máscara e isolamento na espera, remarcar, ou liberado pelo médico (só o admin, com observação).
- **Check-in:** sintomático sem conduta → 422 `SINTOMAS_RESPIRATORIOS_SEM_CONDUTA`; conduta "remarcar" → 422 `SINTOMAS_RESPIRATORIOS_REMARCAR`. A triagem não é obrigatória.
- **Painel do dia:** as triagens, os sintomáticos sem conduta primeiro.

## Consequências
- **Migration 204:** `respiratory_screenings` (gatilho: respostas imutáveis; conduta uma vez).
- **API:** `POST /api/v1/appointments/:id/respiratory-screening` (bot e equipe), `POST /api/v1/respiratory-screenings/:id/conduct`, `GET /api/v1/respiratory-screenings?data=`.
- **Aba "Sintomas respiratórios"** (Preparo e segurança).
- LigaZap: perguntar os sintomas na confirmação da véspera (pendente).
- e2e 98zzzzzzzzu.
