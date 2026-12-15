---
tipo: decisao
status: aceita
data: 2026-12-15
projeto: "[[LigaSystem]]"
tags: [adr, agenda, internacao]
---
# ADR-210: Agenda durante a internação

## Contexto
Quem era internado continuava com consultas e exames ambulatoriais marcados. O paciente faltava, a vaga se perdia e ninguém avisava a fila.

## Decisão
- **Na internação** (reserva reservado → ocupado), a resposta informa quantas consultas dos próximos 30 dias o paciente tem (`agendamentos_a_decidir`). Ficam de fora as que têm leito próprio, como a da própria internação.
- **Painel** por internado: leito, previsão de alta e consultas, com o aviso "antes da alta prevista".
- **Decisão por consulta**, uma vez só:
  - **manter**, com ou sem transporte interno (maca ou cadeira);
  - **liberar a vaga**: cancela com o motivo "paciente internado"; a vaga vai para a lista de espera e o paciente é avisado (`appointment.cancelled`).
- Só para quem está com leito ocupado (`PACIENTE_NAO_INTERNADO`).

## Consequências
- **Migration 193:** `inpatient_appointment_reviews`, imutável.
- **API:** `GET /api/v1/inpatient-appointments` e `POST /inpatient-appointments/{id}/review`.
- **Aba "Agenda na internação"**. Auditoria `inpatient_appointment_review:manter` / `:liberar`.
