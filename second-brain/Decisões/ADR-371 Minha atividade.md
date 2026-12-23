---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, atividade]
---
# ADR-371: Minha atividade

Parte da leva 4 de melhorias de interface (ADR-370 a ADR-379). Nada pago nem externo (ADR-006).

## Contexto
A pessoa não tinha como conferir o que registrou no plantão, por exemplo se já tinha confirmado ou cancelado algo.

## Decisão
- **Rota:** `GET /me/activity` devolve as ações da própria pessoa nos últimos 30 dias (até 100), lidas da auditoria pelo `actor_id`: tipo de ação, registro, mudança de situação e hora.
- **Sem conteúdo:** não devolve o `diff`, que pode ter dado clínico.
- **Tela:** menu Minha conta e busca geral.

## Consequências
- **Sem tabela nova:** só leitura da `audit_logs`.
