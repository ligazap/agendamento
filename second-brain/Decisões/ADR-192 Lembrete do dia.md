---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, whatsapp, ligazap, recepcao]
---
# ADR-192: Lembrete do dia

## Contexto
O lembrete de D-2 e D-1 (`appointment.reminder`) não alcança quem esquece no próprio dia. A vaga de quem não confirmou e não vem fica vazia, sem tempo para encaixe.

## Decisão
- **Regra do hospital:** N horas antes (1 a 12) e os tipos de atendimento (padrão: consultas e exames). Uma regra nova substitui a atual; só é desativada.
- **Envio:** `enqueue_same_day_reminders()` (pg_cron a cada 10 min no Supabase; o worker local) manda `appointment.same_day_reminder` só para quem continua "agendado", no mesmo dia, com WhatsApp e marcado antes da janela. É deduplicado em `notification_log` (kind `same_day`). Não é adiado pela janela de envio (ADR-185).
- **Painel da recepção (dia):** sem resposta, confirmou depois do lembrete, já confirmado, a enviar e vaga liberada.
- **Liberar vaga:** só com o lembrete enviado, o agendamento ainda "agendado" e antes do início. Cancela com o motivo "Sem confirmação no dia" (o horário volta para encaixe e a fila de espera é avisada). A taxa de cancelamento tardio segue a regra de sempre (ADR-175).

## Consequências
- **Migration 177:** `same_day_reminder_rules` (RLS, política, gatilho, SELECT para o worker) e a função `enqueue_same_day_reminders` (EXECUTE só para o worker), com o agendamento no pg_cron.
- **API:** `GET /api/v1/same-day-reminders?data=`, `GET` e `POST /same-day-reminders/settings`, `POST /same-day-reminders/settings/deactivate`, `POST /same-day-reminders/:id/release`.
- **LigaZap:** assinar `appointment.same_day_reminder`; a resposta 1 confirma e a 2 cancela.
