---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, encaixe]
---
# ADR-153: Pedido de encaixe com decisão do médico

## Contexto
O encaixe (consulta fora da grade) era lançado direto pela recepção. Quem decide se cabe mais um paciente no dia é o médico, e o pedido chegava por telefone ou recado. O bot do WhatsApp também não tinha como pedir.

## Decisão
- **Pedido:** a recepção ou o bot registra o paciente, a consulta, o profissional, a data e o turno desejados, a urgência e o motivo.
  - Código `PEC-AAAA-NNNNNN`.
  - Só para consultas; não aceita data passada.
  - Um pedido pendente por paciente, profissional e data.
- **Fila:** urgentes primeiro, com a ocupação do dia (agendamentos e encaixes já marcados) e a marca de data passada.
- **Decisão:** perfil administrador, porque não há perfil de médico.
  - **Aprovar:** escolhe o horário. O encaixe é criado pelo núcleo da agenda (conflitos de sala, cobertura, estoque, aviso), na sala da grade do dia ou na escolhida, com o código do pedido no motivo.
  - **Recusar:** o paciente recebe o aviso pelo LigaZap (`fit_in_request.declined`), sem o motivo, que é interno.
- **Cancelamento:** a recepção cancela o pedido (por exemplo, quando o paciente desiste).
- **Banco:** a decisão é final; um gatilho trava o pedido decidido.

## Consequências
- **Migration 140:** `fit_in_requests`, com RLS, política e gatilho.
- **API:**
  - `GET /api/v1/fit-in-requests?status=`;
  - `POST /fit-in-requests` (recepção, administrador e bot);
  - `/:id/approve` e `/:id/decline` (administrador);
  - `/:id/cancel`.
- **Evento:** `fit_in_request.declined`, que a assinatura do LigaZap precisa incluir.
- **Aba "Pedidos de encaixe"** (prefixo `pe`).
- **e2e 98zzzt.**
