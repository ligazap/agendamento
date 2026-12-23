---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, gestao-administrativa, documentos]
---
# ADR-422: Renovação do documento regulatório com histórico

Parte da leva 9 de melhorias (ADR-420 a ADR-429): gestão administrativa. Nada pago nem externo (ADR-006).

## Contexto
Renovar sem histórico apaga a trilha que a vigilância sanitária pode pedir.

## Decisão
- **Renovar (admin):** a nova validade precisa ser posterior à atual (400 `VALIDADE_NAO_AUMENTA`); o novo número é opcional. Rota `POST /admin-ops/documents/:id/renew`.
- **Histórico:** cada renovação guarda a validade anterior e a nova em `regulatory_renewals`.

## Consequências
- **Auditoria:** `renovar_documento_regulatorio`.
