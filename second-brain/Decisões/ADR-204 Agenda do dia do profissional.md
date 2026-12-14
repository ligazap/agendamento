---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, profissional, whatsapp, ligazap]
---
# ADR-204: Agenda do dia do profissional

## Contexto
Os médicos pediam à recepção, por mensagem, "quem tenho amanhã?". A agenda impressa saía só no dia, e o profissional não sabia quem ainda não tinha confirmado.

## Decisão
- **Configuração por profissional:**
  - o WhatsApp;
  - o horário do envio na véspera (06:00 a 22:00);
  - se manda o dia sem atendimentos.

  Há uma configuração ativa por profissional; a nova substitui a anterior; só é desativada. Só o administrador configura.
- **Envio:** o pg_cron (`enqueue_professional_agendas`, a cada 15 min) manda `professional.daily_agenda`, uma vez por dia, com a lista do dia seguinte:
  - horário;
  - paciente;
  - 1ª consulta, retorno ou encaixe;
  - convênio ou particular;
  - confirmado ou não.
- **Registro do envio:** cada envio fica em `professional_agenda_sends`, com o total e se foi enviado.
- **Prévia:** a tela usa a mesma função SQL (`professional_agenda_payload`).

## Consequências
- **Migration 188:**
  - tabelas `professional_agenda_settings` e `professional_agenda_sends`;
  - funções `professional_agenda_payload` e `enqueue_professional_agendas`;
  - o agendamento no pg_cron;
  - leitura de `financial_records`, `insurers` e `rooms` para o worker.
- **API:** `GET /api/v1/professional-agendas`, `GET /professional-agendas/preview`, `POST /professional-agendas` e `POST /professional-agendas/{id}/deactivate`.
- **Privacidade:** a mensagem leva o nome do paciente ao profissional que vai atendê-lo, para o cuidado. O telefone fica só na configuração.
