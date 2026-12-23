---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, hotelaria, uniformes]
---
# ADR-467: Devolução e baixa de uniformes

Parte da leva 13 de melhorias (ADR-460 a ADR-469): pertences do paciente, achados e perdidos e uniformes. Nada pago nem externo (ADR-006).

## Contexto
Peça perdida, danificada ou contaminada precisa sair do controle com o motivo.

## Decisão
- **Devolução:** encerra a entrega.
- **Baixa:** exige o motivo (perda, dano, desgaste, contaminação), com observação opcional.
- **Situação definitiva:** entrega encerrada não volta a ficar em uso.

## Consequências
- **Auditoria:** `devolver_uniforme` e `baixar_uniforme`.
