---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-582: Passagem de turno

## Contexto
Os recados entre turnos da recepção se perdiam em papel.

## Decisão
- Tabela `reception_handovers`: recados, foto da fila no momento (aguardando, no guichê, chamados, ausentes, ligações a retornar, não chegaram, cortesias pendentes, atrasos de médico), ciência.
- `GET/POST /reception-handovers`, `POST /reception-handovers/:id/ack` (recepção e admin); quem passou não dá ciência (422 MESMA_PESSOA); ciência dupla → 409.

## Consequências
- Lista dos últimos 30 dias; a pendente aparece no topo.
