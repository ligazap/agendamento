---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, servicos-internos, chamados]
---
# ADR-416: Avaliação do atendimento

Parte da leva 8 de melhorias (ADR-410 a ADR-419): serviços internos entre setores. Nada pago nem externo (ADR-006).

## Contexto
A qualidade do suporte interno não era medida.

## Decisão
- **Avaliar:** quem abriu avalia o chamado concluído de 1 a 5, com comentário opcional, uma vez (`/rate`).
- **Respostas:** outra pessoa → 403; não concluído ou já avaliado → 409.
- **Lembrete:** o resumo mostra quantos chamados a pessoa ainda tem para avaliar.

## Consequências
- **Auditoria:** `avaliar_chamado`.
