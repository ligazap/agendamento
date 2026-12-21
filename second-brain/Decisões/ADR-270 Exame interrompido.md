---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, agenda, sadt]
---
# ADR-270: Exame interrompido

## Contexto
Quando o exame é interrompido (claustrofobia, movimento, reação ao contraste, falha do equipamento), o agendamento ficava em atendimento ou era dado como realizado e faturado, e ninguém acompanhava a remarcação.

## Decisão
- **Registro (equipe), no exame em atendimento:** motivo (claustrofobia, movimento, reação ao contraste, mal-estar, falha do equipamento, outro com a observação). O agendamento é liberado como cancelado: sem faturamento, estoque estornado, sem oferta à fila.
- **Remarcação pendente:** marcar o mesmo procedimento para o paciente fecha a pendência (aviso na marcação); ou a equipe dispensa com o motivo. Só o fechamento muda, uma vez.
- **Painel:** as pendências e os motivos dos últimos 90 dias.

## Consequências
- **Migration 212:** `exam_interruptions` e a função `interrupcao_so_fecha`.
- **API:** `POST /api/v1/appointments/:id/interruption`, `POST /api/v1/exam-interruptions/:id/dismiss`, `GET /api/v1/exam-interruptions?situacao=`.
- **Aba "Exame interrompido"** (SADT).
- e2e 98zzzzzzzzzz.
