---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, whatsapp, ligazap]
---
# ADR-202: Ceder a vaga

## Contexto
"Não vou poder ir, mas minha filha precisa da mesma consulta." A recepção cancelava, a vaga ia para a lista de espera e o familiar perdia o horário. Pelo bot, isso nem era possível.

## Decisão
- **Uma transação:**
  - o agendamento original é cancelado sem ir para a fila de espera e sem taxa de cancelamento;
  - o novo é marcado no mesmo horário, com as regras do canal: cobertura, conflitos, limites e o bloqueio por débito.

  Se o novo falhar, nada muda.
- **Bot:** confere o telefone do titular ou de um responsável. Quem recebe a vaga é achado pelo CPF, com o telefone da conversa (o próprio ou de responsável), como no agendamento em família. Outro telefone dá 403.
- **Restrições:**
  - só agendamentos ativos e futuros;
  - não vale para série, jornada ou ciclo;
  - não vale para o mesmo paciente (422).
- **Registro:** `appointment_transfers` liga os dois agendamentos e não é alterado.
- **Avisos:** o evento `appointment.transferred` leva o "de" e o "para". O novo paciente recebe o aviso de criação de sempre.

## Consequências
- **Migration 186:** `appointment_transfers`.
- **Código:** `releaseAppointment` ganha a opção `semFila`.
- **API:** `POST /api/v1/appointments/{id}/transfer` (bot e equipe), `POST /appointment-transfers` (pelo protocolo) e `GET /appointment-transfers`.
