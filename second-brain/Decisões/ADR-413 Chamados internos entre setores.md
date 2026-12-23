---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, servicos-internos, chamados]
---
# ADR-413: Chamados internos entre setores

Parte da leva 8 de melhorias (ADR-410 a ADR-419): serviços internos entre setores. Nada pago nem externo (ADR-006).

## Contexto
Pedidos de TI, copa, serviços gerais e transporte de documentos eram feitos por telefone, sem registro nem prazo.

## Decisão
- **Abrir:** qualquer pessoa da equipe abre um chamado (`POST /internal/requests`) com categoria, prioridade, setor e descrição.
- **Prazo:** definido pela prioridade.
- **Tabela** `internal_requests`.

## Consequências
- **Escopo:** manutenção de equipamentos médicos continua nas ordens de serviço da Manutenção.
- **Auditoria:** `abrir_chamado`.
