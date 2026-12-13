---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, remarcacao, whatsapp]
---
# ADR-165: Limite de remarcações

## Contexto
Pelo bot e pelo portal, o paciente podia remarcar o mesmo atendimento sem fim. Cada remarcação prende e solta horários de outros pacientes.

## Decisão
- **Política:** o administrador define quantas remarcações pelo bot e pelo portal valem por atendimento (1 a 10). Há uma por hospital; a nova substitui a anterior; a desativação é final.
- **Contagem:**
  - segue a cadeia de remarcações (`rescheduled_from`) e conta só as feitas pelos canais automáticos;
  - a remarcação pela recepção não conta e não zera a conta.
- **No limite:** o bot e o portal recebem 422 `LIMITE_REMARCACOES`; a recepção continua remarcando.
- **Painel:** a política e os agendamentos que já chegaram ao limite.
- O canal de cada remarcação fica gravado no agendamento novo.

## Consequências
- **Migration 151:** `reschedule_policies`, com RLS, política e gatilho; e `appointments.reschedule_channel`.
- **API:** `GET /api/v1/reschedule-policy`; `POST /reschedule-policy` e `/deactivate` (administrador).
- **Aba "Limite de remarcações"** (prefixo `kr`).
- **e2e 98zzzzf.**
