---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, apoio, interpretes]
---
# ADR-498: Confirmação e registro do intérprete

Parte da leva 16 de melhorias (ADR-491 a ADR-500): necrotério, elevadores e intérpretes. Nada pago nem externo (ADR-006). Migration 241.

## Contexto
Familiar como intérprete filtra informação e fere a autonomia do paciente, sobretudo no consentimento.

## Decisão
- **Confirmação:** nome e tipo (profissional, da equipe, voluntário ou familiar); consentimento e alta só com profissional ou da equipe (`INTERPRETE_INADEQUADO`; o banco também exige).
- **Fechamento:** realizado (exige confirmação e minutos), não realizado ou cancelado (com motivo).

## Consequências
- Recepção ou admin confirmam e fecham.
