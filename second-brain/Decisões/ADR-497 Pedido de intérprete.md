---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, apoio, interpretes]
---
# ADR-497: Pedido de intérprete

Parte da leva 16 de melhorias (ADR-491 a ADR-500): necrotério, elevadores e intérpretes. Nada pago nem externo (ADR-006). Migration 241.

## Contexto
Paciente surdo ou estrangeiro sem intérprete não entende orientação nem consentimento. A acessibilidade (ADR-162) só marca a necessidade.

## Decisão
- **Tabela:** `interpreter_requests` (código IT-NNNNNN, paciente, Libras ou idioma, modalidade presencial, vídeo ou telefone, contexto, horário, local).
- **Regras:** "outro" exige o nome do idioma; horário não passado e até 90 dias; um pedido por paciente por hora.

## Consequências
- Qualquer pessoa da equipe pode pedir.
