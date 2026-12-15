---
tipo: decisao
status: aceita
data: 2026-12-15
projeto: "[[LigaSystem]]"
tags: [adr, agenda, checkin, whatsapp]
---
# ADR-212: Acompanhante obrigatório

## Contexto
Procedimentos com sedação exigem um acompanhante adulto. O paciente chegava sozinho, o procedimento era suspenso e a vaga se perdia.

## Decisão
- **Regra por procedimento** (só admin): idade mínima (16 a 21, padrão 18), motivo, e se bloqueia o check-in ou só avisa. A regra só pode ser desativada.
- **Informar:** pelo bot (com o telefone ou CPF do titular) ou pela recepção. Exige nome, parentesco e a declaração da idade mínima; o telefone do acompanhante é opcional e fica cifrado.
- **Conferir na chegada** (recepção): documento com foto. Depois de conferido, os dados não mudam.
- **Check-in** (`em_atendimento`) bloqueado sem conferência (`ACOMPANHANTE_NAO_CONFERIDO`) quando a regra bloqueia.
- **Lembrete na véspera:** pg_cron `ligasystem-acompanhante` (21:17 UTC, 18:17 em Brasília) manda `appointment.companion_reminder` uma vez por agendamento.

## Consequências
- **Migration 195:** `procedure_companion_rules`, `appointment_companions` e `companion_reminders`. Também `enqueue_companion_reminders` com grants do worker e `private.pii_rotacionar()`, que agora inclui os telefones dos acompanhantes e dos pedidos de ligação.
- **API:** `GET/POST /api/v1/companion-rules`, `POST /companion-rules/{id}/deactivate`, `GET /companions?data=`, `POST /appointments/{id}/companion` e `/companion/check`.
- **Aba "Acompanhante"**. Auditoria `companion_rule` e `appointment_companion`.
