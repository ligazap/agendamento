---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, equipe, plantao]
---
# ADR-392: Passagem de plantão administrativa

Parte da leva 6 de melhorias (ADR-390 a ADR-399): comunicação interna da equipe. Nada pago nem externo (ADR-006).

## Contexto
A troca de turno da recepção, farmácia e faturamento era feita de boca ou em caderno, e pendências se perdiam.

## Decisão
- **Registrar:** cada setor registra a passagem (`POST /handoffs`) com o turno, um resumo e até 20 pendências.
- **Ver:** só o próprio setor (e o admin) vê e age (`GET /handoffs`, 7 dias); outro setor → 403.
- **Tabela** `shift_handoffs` (migration 231).

## Consequências
- **Auditoria:** `passar_plantao`.
- **Escopo:** administrativo. A passagem assistencial continua na enfermagem.
