---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, agenda, recepcao]
---
# ADR-686: Ações em lote na agenda

## Contexto
No Conceive, a recepção seleciona vários agendamentos e confirma ou desmarca de uma vez. No Croft, só a remarcação era em lote (ADR-142).

## Decisão
- `POST /api/v1/appointments/bulk` (recepção e admin): confirmar, registrar falta ou cancelar até 50 agendamentos.
- Cada item passa pela mesma regra da ação individual: prazo, taxa, estoque, fila de espera e mensagem ao paciente.
- O item que falha não desfaz os outros e volta com o motivo.
- Falta só depois do horário. Cirurgia fica fora do cancelamento em lote.
- Na agenda do médico, o que o filtro esconde sai da seleção, para ninguém agir sobre quem não está vendo.

## Consequências
- Sem migration. O clique repetido não executa duas vezes (`Idempotency-Key`).
