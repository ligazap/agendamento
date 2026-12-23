---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, servicos-internos, reservas]
---
# ADR-410: Catálogo de salas e equipamentos de apoio

Parte da leva 8 de melhorias (ADR-410 a ADR-419): serviços internos entre setores. Nada pago nem externo (ADR-006).

## Contexto
Salas de reunião, auditório, projetor e notebook eram reservados por mensagem e caderno, com choques frequentes.

## Decisão
- **Catálogo:** o admin cadastra salas e equipamentos de apoio (`POST` e `PATCH /internal/resources`), com lugares e observação; desativa em vez de apagar.
- **Tabela** `shared_resources` (migration 233): RLS `tenant_isolation`, sem DELETE, sem acesso de anon e authenticated.

## Consequências
- **Escopo:** não se mistura com salas e equipamentos assistenciais da agenda de pacientes.
- **Auditoria:** `criar_recurso` e `editar_recurso`.
