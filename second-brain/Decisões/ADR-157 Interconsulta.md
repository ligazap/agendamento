---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, interconsulta, parecer]
---
# ADR-157: Interconsulta (pedido de parecer)

## Contexto
O médico assistente pedia o parecer de outra especialidade por bilhete ou telefone, sem prazo nem registro da resposta. O encaminhamento (ADR-101) não serve: ele transfere o cuidado, tem prazo em dias e não tem resposta registrada no sistema.

## Decisão
- **Pedido:** registrado pela recepção ou secretaria em nome do médico solicitante, que precisa ser médico e de outra especialidade. Código `ITC-`.
  - Especialidade e, opcionalmente, o especialista (que precisa ser da especialidade).
  - Ambulatorial ou internado; no internado, o leito é obrigatório.
  - A pergunta clínica.
  - Prioridade, que define o prazo: urgente 24 h, prioritária 72 h, rotina 7 dias.
- **Agendar:** uma consulta de parecer (subtipo `parecer`) da especialidade, pelo núcleo da agenda.
  - O horário precisa ser de consulta da especialidade e, se houver especialista indicado, dele.
  - Se a consulta for cancelada, remarcada ou o paciente faltar, a interconsulta pode ser agendada de novo.
- **Responder:** o parecer de um profissional da especialidade, registrado uma vez.
- **Cancelar:** com motivo. Resposta e cancelamento são finais (gatilho).
- **Fila:** abertas, com as fora do prazo primeiro, mais os indicadores de 30 dias (respondidas, % no prazo, mediana de horas até a resposta).
- **Acesso:** a pergunta e o parecer são clínicos, então só a recepção e o administrador veem.

## Consequências
- **Migration 144:** `consult_requests`, com RLS, política e gatilho.
- **API:**
  - `GET /api/v1/consult-requests` e `/:id`;
  - `POST /consult-requests`, `/:id/schedule`, `/:id/answer` e `/:id/cancel`.
- **Aba "Interconsulta"** (prefixo `ic`).
- **e2e 98zzzx.**
