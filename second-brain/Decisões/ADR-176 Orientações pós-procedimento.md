---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, orientacoes, whatsapp]
---
# ADR-176: Orientações pós-procedimento

## Contexto
Depois da endoscopia, da biópsia ou da quimioterapia, o paciente saía com orientações verbais ou um papel que se perdia. Dúvidas e idas ao pronto-atendimento por falta de informação eram comuns.

## Decisão
- **Orientação por procedimento** (administrador): título, cuidados, sinais de alerta e contato. Uma ativa por procedimento; só é desativada.
- **Envio automático:** na baixa do atendimento (realizado), o paciente recebe as orientações pelo LigaZap (evento `appointment.aftercare`, com `mensagem_whatsapp`), uma vez por atendimento. A resposta da baixa traz `orientacoes_pos`.
- **Reenvio** (recepção e administrador), pelo agendamento ou pelo protocolo. O atendimento precisa estar realizado e o procedimento precisa ter orientação (senão 422).
- **Sem WhatsApp:** o envio fica registrado como não entregue, com o aviso de entregar impresso.
- É mensagem de cuidado (essencial): não depende do consentimento para mensagens não essenciais.

## Consequências
- **Migration 162:** `aftercare_instructions` e `aftercare_sends`, com RLS, política e gatilhos (o envio não muda).
- **API:**
  - `GET /api/v1/aftercare-instructions`;
  - `POST /aftercare-instructions` e `/:id/deactivate` (administrador);
  - `GET /appointments/:id/aftercare` (histórico);
  - `POST /appointments/:id/aftercare` e `POST /aftercare-sends` (por protocolo).
- **Aba "Orientações pós-procedimento"** (prefixo `kn`).
- **e2e 98zzzzq.**
