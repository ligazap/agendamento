---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, agenda, recepcao, convenio]
---
# ADR-275: Validade do pedido médico

## Contexto
O convênio glosa o exame feito com o pedido médico vencido (validade comum de 30 a 60 dias da emissão). A recepção só percebia na conferência da guia, depois do exame.

## Decisão
- **Validade (admin):** em dias (7 a 365), geral ou por convênio; a do convênio vence a geral. Uma ativa por convênio e uma geral; só desativadas.
- **Pedido (recepção):** data de emissão (não futura) e o médico solicitante, por exame; só inserção; vale o mais recente.
- **Marcação:** aviso com a validade. **Check-in do exame:** sem pedido → 422 PEDIDO_NAO_REGISTRADO; emitido há mais dias que a validade na data do exame → 422 PEDIDO_VENCIDO.
- **Painel do dia:** exames com o convênio e a situação do pedido (sem regra, sem pedido, válido, vencido) e a data de vencimento.

## Consequências
- **Migration 213:** `request_validity_settings` (trava `regra_so_desativa`) e `appointment_requests` (trava `so_insercao`).
- **API:** `GET/POST /api/v1/request-validity-settings` (+`/:id/deactivate`), `POST /api/v1/appointments/:id/medical-request`, `GET /api/v1/medical-requests?data=`.
- **Aba "Validade do pedido médico"** (Preparo).
- e2e 98zzzzzzzzzze.
