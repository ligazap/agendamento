---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, facilidades, estacionamento]
---
# ADR-450: Vagas do estacionamento

Parte da leva 12 de melhorias (ADR-450 a ADR-459): facilidades da equipe. Nada pago nem externo (ADR-006).

## Contexto
O estacionamento do hospital tem vagas legais (PCD, idoso, gestante), de ambulância, de carga e da equipe, sem cadastro.

## Decisão
- **Cadastro (admin):** vagas com código único (normalizado em maiúsculas) e tipo: equipe, diretoria, PCD, idoso, gestante, ambulância, carga.
- **Tela:** mapa simples das vagas, com as fixas destacadas.
- **Tabela** `parking_spots` (migration 237): RLS `tenant_isolation`, sem DELETE, sem acesso de anon e authenticated.

## Consequências
- **Auditoria:** `criar_vaga`.
