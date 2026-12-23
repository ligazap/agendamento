---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, rotina, checklist]
---
# ADR-400: Checklist de abertura e fechamento do setor

Parte da leva 7 de melhorias (ADR-400 a ADR-409): rotina administrativa do setor. Nada pago nem externo (ADR-006).

## Contexto
A abertura e o fechamento dos setores (computadores, painel de senhas, cadeiras de rodas, cofre) dependiam da memória de quem estava no turno.

## Decisão
- **Cadastro:** o admin cadastra checklists por setor e momento (abertura, fechamento, rotina), com 1 a 40 itens (`POST` e `PATCH /routine/checklists`).
- **Desativar:** em vez de apagar.
- **Tabela** `sector_checklists` (migration 232): RLS `tenant_isolation`, sem DELETE, sem acesso de anon e authenticated.

## Consequências
- **Auditoria:** `criar_checklist` e `editar_checklist`.
