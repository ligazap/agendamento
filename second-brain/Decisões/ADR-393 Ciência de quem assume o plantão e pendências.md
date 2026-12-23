---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, equipe, plantao]
---
# ADR-393: Ciência de quem assume o plantão e pendências

Parte da leva 6 de melhorias (ADR-390 a ADR-399): comunicação interna da equipe. Nada pago nem externo (ADR-006).

## Contexto
A passagem só vale se quem assume confirma e acompanha as pendências.

## Decisão
- **Assumir:** outra pessoa do setor assume (`POST /handoffs/:id/ack`) com uma observação opcional. Quem passou não assume a própria: 409 no serviço e trava no banco.
- **Pendências:** marcadas como feitas ou desfeitas (`POST /handoffs/:id/pending/:i`), com o nome de quem marcou.

## Consequências
- **Auditoria:** `assumir_plantao` e `pendencia_plantao`.
