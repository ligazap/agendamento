---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, qualidade, leitura]
---
# ADR-433: Leitura obrigatória da versão vigente

Parte da leva 10 de melhorias (ADR-430 a ADR-439): documentos da qualidade e comissões. Nada pago nem externo (ADR-006).

## Contexto
A equipe precisa comprovar que conhece o procedimento em vigor.

## Decisão
- **Confirmação:** "Li e entendi" registra a leitura da versão vigente, uma vez por pessoa (de novo → 409). Rascunho e versão obsoleta não podem ser confirmados.
- **Nova versão:** pede nova leitura.
- **Acompanhamento:** filtro "Que ainda não li"; o admin vê quem leu e quando (`GET /quality/versions/:id/reads`).

## Consequências
- **Tabela** `quality_document_reads`.
- **Auditoria:** `confirmar_leitura_documento`.
