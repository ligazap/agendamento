---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, hotelaria, uniformes]
---
# ADR-466: Entrega de uniformes

Parte da leva 13 de melhorias (ADR-460 a ADR-469): pertences do paciente, achados e perdidos e uniformes. Nada pago nem externo (ADR-006).

## Contexto
Pijamas cirúrgicos e jalecos somem; sem registro por pessoa não há como cobrar nem planejar compra.

## Decisão
- **Entrega (admin e recepção):** pessoa, setor, peça (jaleco, pijama cirúrgico, calça, camisa, avental, sapato, touca), tamanho e quantidade.
- **Limite:** até 5 peças de cada tipo em uso por pessoa, sem diferença de maiúsculas no nome (409 `LIMITE_PECAS`), com trava contra entregas simultâneas.
- **Troca:** entrega com mais de 1 ano aparece como "trocar".
- **Tabela** `staff_uniform_issues`.

## Consequências
- **Auditoria:** `entregar_uniforme`.
