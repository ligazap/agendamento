---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-554: Termos assinados na ficha

## Contexto
Consentimentos, termos de quimioterapia e de contraste ficavam em telas separadas.

## Decisão
- Aba **Termos** na ficha (`GET /patients/:id/termos`): consentimentos da LGPD, documentos para assinatura, termos de quimioterapia e de contraste, com situação, canal, código e validade.

## Consequências
- Uma vista só para conferir o que o paciente já assinou.
