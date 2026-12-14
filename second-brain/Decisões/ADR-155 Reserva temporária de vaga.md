---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, reserva, slot]
---
# ADR-155: Reserva temporária de vaga

## Contexto
Entre oferecer um horário e o paciente confirmar (convênio, transporte, acompanhante), outro atendente ou o bot podia ocupar a vaga. Isso gerava o erro "horário acabou de ser ocupado" e retrabalho.

## Decisão
- **Reserva:** recepção ou bot.
  - Duração de 1 a 15 minutos (padrão 5), a partir do `slot_token` da busca.
  - Opcionalmente vinculada a um paciente.
  - Usa os mesmos locks e a mesma checagem de conflito do agendamento; não aceita duas reservas no mesmo recurso e horário.
- **Enquanto ativa:**
  - o horário some da busca de horários;
  - outro agendamento normal no mesmo recurso recebe 409 `HORARIO_RESERVADO`, com o fim da reserva;
  - o encaixe não é afetado.
- **Uso:**
  - o agendamento com `reserva_id` usa a vaga se for o mesmo horário e recursos, e o mesmo paciente quando a reserva tem paciente;
  - a reserva passa a "usada", ligada ao agendamento.
- **Fim:** liberação manual, ou o vencimento, que dispensa rotina porque o filtro olha `expires_at`.
- **Painel:** ativas, com o tempo restante, as últimas 24 horas e a conversão em agendamento em 30 dias.

## Consequências
- **Migration 142:** `slot_holds`, com índice GiST das ativas, RLS, política e gatilho.
- **API:**
  - `GET /api/v1/slot-holds`;
  - `POST /slot-holds` e `/:id/release` (recepção e bot);
  - `POST /appointments` aceita `reserva_id`.
- **Custo:** uma consulta a mais por agendamento e por busca de horários.
- **Aba "Reservas de vaga"** (prefixo `rv`).
- **e2e 98zzzv.**
