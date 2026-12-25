---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-567: Ligações recebidas

## Contexto
A recepção não sabia quantas ligações atendia, por quê nem em que horário.

## Decisão
- `reception_calls`: motivo (agendar, remarcar, cancelar, confirmar, dúvida, resultado, financeiro, reclamação, outro), desfecho (resolvido, agendou, remarcou, cancelou, retornar, transferido, sem solução), paciente e agendamento opcionais (pelo protocolo), nome, duração e observação.
- Do telefone ficam só os 4 últimos dígitos. `GET/POST /reception-calls` (recepção e admin); `?retornar=sim` lista o "retornar a ligação" dos últimos 7 dias.
- Relatório `GET /reports/reception-calls?de=&ate=` (admin, até 92 dias): por hora, motivo e desfecho, % resolvidas e duração média.

## Consequências
- Registro manual: não há integração com telefonia (projeto gratuito).
