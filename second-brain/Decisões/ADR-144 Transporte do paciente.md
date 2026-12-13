---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, transporte, tfd, ambulancia]
---
# ADR-144: Transporte do paciente

## Contexto
Muitos pacientes oncológicos vêm de outros municípios pelo TFD (tratamento fora do domicílio), pela van da prefeitura ou de ambulância. Quando o agendamento muda, o transporte continua marcado para a data antiga, e o paciente perde a vaga ou chega sem atendimento.

## Decisão
- **Pedido ligado ao agendamento:**
  - tipo (TFD, ambulância, van da prefeitura, carro do hospital, outro) e transportador;
  - local e horário de embarque, no dia do agendamento e antes do horário dele;
  - volta, acompanhante e mobilidade (deambula, cadeira de rodas, maca);
  - um pedido ativo por agendamento.
- **Fluxo:** solicitado → confirmado (com a referência do transportador) → realizado; ou cancelado, com motivo.
- **Revisão automática:** se o agendamento é cancelado, remarcado ou tem falta, um gatilho do banco marca o pedido pendente "em revisão", com o motivo.
  - O pedido em revisão não pode ser confirmado nem realizado.
  - A recepção transfere o pedido para outro agendamento do mesmo paciente (volta a solicitado, para reconfirmar) ou cancela.
- **Painel:** os pedidos do período (padrão: hoje e 7 dias), mais todos os que estão em revisão.

## Consequências
- **Migration 132:**
  - `transport_requests`;
  - gatilho que só deixa alterar o pedido pendente;
  - gatilho `appointments_transporte_revisao` na mudança de status do agendamento.
  - RLS e política.
- **API:**
  - `GET /api/v1/transports`, `/transports/patient` e `/transports/:id`;
  - `POST /transports`, `/transports/:id/confirm`, `/transports/:id/done`, `/transports/:id/cancel` e `/transports/:id/move`.
- **Aba "Transporte"** (prefixo `tv`).
- **e2e 98zzzk.**
