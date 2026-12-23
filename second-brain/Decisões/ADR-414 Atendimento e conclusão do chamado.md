---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, servicos-internos, chamados]
---
# ADR-414: Atendimento e conclusão do chamado

Parte da leva 8 de melhorias (ADR-410 a ADR-419): serviços internos entre setores. Nada pago nem externo (ADR-006).

## Contexto
Chamado sem responsável não anda.

## Decisão
- **Assumir:** qualquer pessoa da equipe assume um chamado aberto (`/assume`). Assumir de novo → 409.
- **Concluir:** só o atendente (ou o admin) conclui (`/close`) com a solução. Concluir sem assumir → 409.
- **Cancelar:** quem abriu (ou o admin) cancela com motivo (`/cancel`).
- **Coerência:** o banco exige atendente para "em atendimento" e nota para encerrar.

## Consequências
- **Auditoria:** `assumir_chamado`, `concluir_chamado` e `cancelar_chamado`.
