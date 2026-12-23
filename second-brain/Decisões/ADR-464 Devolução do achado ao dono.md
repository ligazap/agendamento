---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, hotelaria, achados]
---
# ADR-464: Devolução do achado ao dono

Parte da leva 13 de melhorias (ADR-460 a ADR-469): pertences do paciente, achados e perdidos e uniformes. Nada pago nem externo (ADR-006).

## Contexto
Entregar a quem não é o dono é pior que não devolver.

## Decisão
- **Devolução:** quem reclama descreve o objeto (10 a 300 caracteres), informa o nome e os 4 últimos caracteres do documento.
- **Categorias de valor:** só a recepção ou a administração devolvem (403 `SO_RECEPCAO`).

## Consequências
- **Auditoria:** `devolver_achado`.
