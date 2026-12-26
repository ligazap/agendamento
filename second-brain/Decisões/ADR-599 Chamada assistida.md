---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, fila]
---
# ADR-599: Chamada assistida

## Contexto
Paciente com deficiência visual ou auditiva não ouve ou não vê a chamada na TV.

## Decisão
- `POST /queue/tickets/:id/assisted {tipo|null, obs}` (recepção e admin): visual, auditiva, mobilidade, cognitiva ou outro (com observação).
- A senha aparece com a marca na fila e a chamada avisa a recepção para buscar o paciente pessoalmente.

## Consequências
- A marca vale para a senha do dia; o cadastro do paciente já tem as necessidades de acessibilidade (ADR anterior), que continuam no agendamento.
