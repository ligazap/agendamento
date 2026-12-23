---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, facilidades, crachas]
---
# ADR-458: Consulta do crachá na portaria

Parte da leva 12 de melhorias (ADR-450 a ADR-459): facilidades da equipe. Nada pago nem externo (ADR-006).

## Contexto
A portaria precisa confirmar na hora se o crachá ainda vale.

## Decisão
- **Rota:** `GET /facilities/badges/check/:codigo` responde válido ou não, com o motivo: não encontrado, bloqueado ou devolvido (com o motivo), ou vencido.
- **Tela:** o mesmo campo da placa reconhece o formato CRA-000000.

## Consequências
- **Auditoria:** cada consulta fica registrada (`consultar_cracha`).
