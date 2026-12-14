---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, faltas, financeiro, particular]
---
# ADR-175: Taxa de falta e cancelamento tardio

## Contexto
No particular, a falta e o cancelamento em cima da hora deixavam o horário vazio sem nenhuma compensação. A clínica cobrava na conversa, sem registro nem regra.

## Decisão
- **Política** (administrador):
  - para um procedimento ou geral; a do procedimento vence;
  - horas do cancelamento tardio (1 a 168), valor do cancelamento tardio e valor da falta (um deles maior que zero).
- **Só no particular** (situação financeira particular antes do cancelamento):
  - o cancelamento a menos das horas da política gera a taxa de cancelamento tardio, exceto quando o motivo padronizado é do hospital, clínico ou do convênio;
  - a falta gera a taxa de falta;
  - remarcar não gera taxa.
- No agendamento particular, o aviso da política vai nos avisos de cobertura.
- A resposta do cancelamento e da falta traz `taxa`, que também vai nos eventos `appointment.cancelled` e `appointment.no_show`.
- **A taxa pendente entra na pendência financeira** do paciente, que pode bloquear novos agendamentos (`block_on_financial_pendency`).
- **Recepção, faturamento e administrador** recebem (forma de pagamento) ou isentam (motivo). A taxa fechada não muda.

## Consequências
- **Migration 161:** `no_show_fee_policies` e `appointment_fees`, com RLS, política e gatilhos.
- **API:**
  - `GET /api/v1/fee-policies`;
  - `POST /fee-policies` e `/:id/deactivate` (administrador);
  - `GET /appointment-fees`;
  - `POST /appointment-fees/:id/pay` e `/:id/waive`.
- **Aba "Taxa de falta"** (prefixo `kt`).
- **e2e 98zzzzo.**
