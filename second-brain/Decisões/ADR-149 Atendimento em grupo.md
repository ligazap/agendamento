---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, grupo, educacao, reabilitacao]
---
# ADR-149: Atendimento em grupo

## Contexto
O hospital faz educação pré-quimioterapia, grupos de apoio e reabilitação em turmas. A agenda só conhecia atendimentos individuais: a turma ficava em planilha, e o horário do profissional e da sala continuava aberto para consultas.

## Decisão
- **Sessão:**
  - título e tipo (educação, apoio, reabilitação ou outro);
  - profissional e sala opcional;
  - data, início e fim;
  - capacidade de 2 a 50.
- **A sessão reserva a agenda por um bloqueio** (`schedule_blocks`) no profissional e na sala.
  - A busca de horários, o bot e o encaixe deixam de oferecer o período.
  - Não cria com agendamento ou bloqueio no horário (409).
  - O bloqueio não sai pela aba Bloqueios (409 `BLOQUEIO_DE_GRUPO`), só cancelando a sessão.
- **Inscrição:**
  - por prontuário, até a capacidade; depois, lista de espera da turma.
  - Quando um inscrito sai, o primeiro da espera é inscrito e avisado.
- **Presença:** depois do início, quem não for marcado presente fica com falta. A espera é encerrada, e a sessão passa a realizada.
- **Cancelar a sessão:** cancela as inscrições, libera a agenda e avisa os participantes.
- **Avisos:** evento `group_session.notice` (inscrição, espera, vaga ou cancelamento), com a mensagem do WhatsApp.

## Consequências
- **Migration 137:**
  - `group_sessions` e `group_enrollments`;
  - gatilhos que só deixam mudar a situação; presença, falta e cancelamento são finais.
  - RLS e política.
- **API:**
  - `GET /api/v1/group-sessions`, `/group-sessions/patient` e `/group-sessions/:id`;
  - `POST /group-sessions`, `/:id/enroll`, `/enrollments/:id/leave`, `/:id/attendance` e `/:id/cancel`.
- **Aba "Grupos"** (prefixo `gs`).
- **e2e 98zzzp.**
