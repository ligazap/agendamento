---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, hotelaria, pertences]
---
# ADR-462: Pertences não retirados vão para achados e perdidos

Parte da leva 13 de melhorias (ADR-460 a ADR-469): pertences do paciente, achados e perdidos e uniformes. Nada pago nem externo (ADR-006).

## Contexto
Pertences de pacientes que receberam alta ou faleceram ficam esquecidos e lotam o guarda-volumes.

## Decisão
- **Esquecido:** pertence guardado há 30 dias ou mais é destacado na lista e soma no contador.
- **Envio a achados (admin e recepção):** só após o prazo; cria um achado AP ligado ao pertence (um por pertence). Com valores, a categoria precisa ser de valor (documento, dinheiro, joia, eletrônico).
- **Destino seguinte:** segue as regras do achado (ADR-465).

## Consequências
- **Auditoria:** `encaminhar_achados`.
