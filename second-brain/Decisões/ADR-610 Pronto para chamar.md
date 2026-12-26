---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, fila]
---
# ADR-610: Pronto para chamar

## Contexto
O paciente era chamado e só no consultório se descobria a guia sem autorização ou a carteirinha vencida.

## Decisão
- A fila (`GET /queue`) e a resposta da chamada trazem `pendencias` de cada senha: guia aguardando ou negada, carteirinha vencida, documento obrigatório não entregue, débito, preparo não confirmado e termo a assinar.
- Não bloqueia a chamada: aparece como selo na fila e no aviso da chamada.

## Consequências
- Reaproveita as regras das pendências de amanhã (ADR-583).
