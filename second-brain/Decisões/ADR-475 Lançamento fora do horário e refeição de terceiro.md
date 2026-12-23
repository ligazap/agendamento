---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, refeitorio]
---
# ADR-475: Lançamento fora do horário e refeição de terceiro

Parte da leva 14 de melhorias (ADR-470 a ADR-479): voluntariado, refeitório da equipe e empréstimo de itens. Nada pago nem externo (ADR-006).

## Contexto
Plantões estendidos e prestadores de serviço também comem no refeitório.

## Decisão
- **Fora do horário:** só recepção ou administração, com o motivo.
- **Terceiro ou visitante sem crachá:** só recepção ou administração, com nome, empresa ou setor e motivo.

## Consequências
- **Auditoria:** `refeicao_fora_do_horario` e `refeicao_convidado`.
