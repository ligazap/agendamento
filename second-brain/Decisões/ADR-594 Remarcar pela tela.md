---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-594: Remarcar pela tela

## Contexto
A API remarcava (PATCH /appointments/:id/reschedule), mas a tela da agenda não tinha o botão: a recepção cancelava e marcava de novo, perdendo a ligação entre os dois e a autorização do convênio.

## Decisão
- Ação "Remarcar" no agendamento agendado ou confirmado (grade do dia, lista e detalhes), menos cirurgia (mapa cirúrgico).
- `GET /appointments/:id/reschedule-options?de=&mesmo_profissional=sim|nao&periodo=manha|tarde|qualquer` (recepção e admin): até 12 horários livres do mesmo serviço em 30 dias, 4 por dia, sem o horário atual.
- A janela mostra os horários, os filtros e o motivo; a remarcação usa a rota de sempre (o horário antigo volta à agenda e a autorização é aproveitada).

## Consequências
- Sem rota nova de escrita: a regra continua num lugar só (rescheduleAppointment).
