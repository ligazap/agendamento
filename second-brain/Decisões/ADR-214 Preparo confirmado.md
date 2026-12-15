---
tipo: decisao
status: aceita
data: 2026-12-15
projeto: "[[LigaSystem]]"
tags: [adr, agenda, checkin, whatsapp, portal]
---
# ADR-214: Preparo confirmado

## Contexto
O preparo (jejum, suspensão de remédio, contraste) já ia no agendamento, mas ninguém sabia se o paciente tinha feito. Sem o preparo, o exame era suspenso na hora e a vaga se perdia.

## Decisão
- **Regra por preparo** (só admin): vale para todos os procedimentos com aquele preparo; bloqueia o check-in ou só avisa. Uma ativa por preparo; só é desativada.
- **Pergunta na véspera:** pg_cron `ligasystem-preparo` (21:23 UTC, 18:23 em Brasília) manda `appointment.prep_check` uma vez por agendamento ainda não confirmado, com as respostas 1, 2 e 3.
- **Resposta** (confirmado, não fez, dúvida) pelo bot (com o telefone ou CPF do titular), pelo portal ou pela recepção; pode ser trocada até o check-in. "Não fez" e "dúvida" pedem contato da equipe.
- **Check-in** (`em_atendimento`) bloqueado sem o preparo confirmado (`PREPARO_NAO_CONFIRMADO`) quando a regra bloqueia; a recepção pode confirmar na chegada.

## Consequências
- **Migration 197:** `prep_confirmation_rules`, `prep_confirmations` e `prep_reminders`; `enqueue_prep_reminders` com grants do worker (e o worker em `src/worker.ts`).
- **API:** `GET/POST /api/v1/prep-rules`, `POST /prep-rules/{id}/deactivate`, `POST /appointments/{id}/prep`, `GET /prep-confirmations?data=`.
- **Aba "Preparo confirmado"** e formulário no portal. Auditoria `prep_rule` e `prep_confirmation`.
