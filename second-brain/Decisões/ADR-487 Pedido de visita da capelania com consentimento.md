---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, capelania]
---
# ADR-487: Pedido de visita da capelania com consentimento

Parte da leva 15 de melhorias (ADR-481 a ADR-490): prestadores terceirizados, obras com avaliação de risco de infecção (ICRA) e capelania. Nada pago nem externo (ADR-006). Migration 240.

## Contexto
O apoio espiritual faz parte do cuidado integral, sobretudo em oncologia e fim de vida, mas só com a vontade do paciente (liberdade de crença).

## Decisão
- **Tabela:** `chaplaincy_requests` (código CP-NNNNNN, paciente, local, credo opcional, quem pediu, consentimento, prioridade, prazo).
- **Regras:** sem consentimento é `CONSENTIMENTO_OBRIGATORIO` (o banco também exige); um pedido aberto por paciente; paciente de outro hospital é 404.

## Consequências
- O credo é opcional e livre.
- Qualquer pessoa da equipe pode pedir.
