---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-552: Preferências de contato

## Contexto
Paciente que pede para não receber lembretes ou prefere ligação não tinha onde ficar registrado.

## Decisão
- Aba **Contato** na ficha (`GET/PUT /patients/:id/contato`): canal preferido, melhor horário, observação e "não quero lembretes", junto com os consentimentos da LGPD (registráveis ali mesmo).
- O filtro está no banco: um gatilho em `webhook_outbox` descarta os lembretes automáticos (véspera, do dia, do acompanhante, retorno e pós-atendimento) de quem pediu, inclusive os do pg_cron, e registra cada um em `patient_message_suppressions`; confirmações e avisos de mudança seguem.

## Consequências
- A vontade do paciente vale para todos os envios, sem mexer em cada rotina.
