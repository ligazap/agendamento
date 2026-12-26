---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-616: Remarcar os fora da grade

## Contexto
Editar ou encerrar a grade listava quem ficou fora, mas a remarcação em lote exigia digitar os protocolos.

## Decisão
- Na tela da grade, "Mandar para a remarcação em lote" cria um lote manual (`POST /reschedule-batches`, até 100) com esses agendamentos, com o mesmo médico ou qualquer um da especialidade, e abre a tela da Remarcação em lote.

## Consequências
- Nenhuma rota nova: usa a remarcação em lote (ADR-142).
