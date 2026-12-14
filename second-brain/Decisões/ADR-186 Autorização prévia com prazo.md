---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, convenio, faturamento, ligazap]
---
# ADR-186: Autorização prévia com prazo

## Contexto
O agendamento por convênio que exige autorização ficava "pendente de autorização" sem registro de quando e como foi pedido à operadora. O atendimento chegava sem a senha e o paciente voltava para casa.

## Decisão
- **Pedido à operadora** (recepção, faturamento e administrador) para o agendamento ativo que aguarda autorização: canal (portal da operadora, telefone, e-mail, TISS, presencial), protocolo da operadora e prazo de resposta (padrão pelo tipo: consulta 14, exame 10, cirurgia 21, medicação 10 dias; ou informado, 1 a 60). Um pedido aberto por agendamento.
- **Paciente avisado** pelo LigaZap: evento `appointment.authorization_requested` com o convênio, o prazo e `mensagem_whatsapp`.
- **Resposta** (faturamento e administrador): autorizada exige a senha; negada, o motivo. Vai para o financeiro do agendamento pelo fluxo de sempre (`appointment.authorization_updated`). O pedido respondido não muda. Cancelar fecha sem resposta.
- **Painel de risco:** agendamentos futuros aguardando autorização, com o pedido e o risco: sem pedido, prazo vencido, prazo depois do atendimento, atendimento em até 48 h ou no prazo.

## Consequências
- **Migration 172:** `authorization_requests`, com RLS, política e gatilho (só o pedido aberto recebe a resposta).
- **API:** `GET` e `POST /api/v1/authorization-requests`, `POST /authorization-requests/:id/answer` e `/cancel`, `GET /appointments/:id/authorization-requests`. Erros `SEM_PENDENCIA_AUTORIZACAO`, `PEDIDO_ABERTO`, `PEDIDO_RESPONDIDO`, `SENHA_OBRIGATORIA`, `MOTIVO_OBRIGATORIO`.
- **Interface:** aba Autorização prévia. **e2e 98zzzzza.**
