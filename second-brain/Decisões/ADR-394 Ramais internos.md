---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, equipe, ramais]
---
# ADR-394: Ramais internos

Parte da leva 6 de melhorias (ADR-390 a ADR-399): comunicação interna da equipe. Nada pago nem externo (ADR-006).

## Contexto
A lista de ramais ficava impressa e desatualizada na parede da recepção.

## Decisão
- **Manter:** o admin cadastra e edita (`POST` e `PATCH /phone-directory`) setor, nome, ramal e observação; desativa em vez de apagar.
- **Buscar:** a equipe busca por setor, nome ou número (`GET /phone-directory?busca=`); `%` e `_` são tratados como texto.
- **Copiar:** clique no ramal para copiar.
- **Tabela** `phone_directory` (migration 231).

## Consequências
- **Auditoria:** `criar_ramal` e `editar_ramal`.
