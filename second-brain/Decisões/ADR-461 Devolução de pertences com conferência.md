---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, hotelaria, pertences]
---
# ADR-461: Devolução de pertences com conferência

Parte da leva 13 de melhorias (ADR-460 a ADR-469): pertences do paciente, achados e perdidos e uniformes. Nada pago nem externo (ADR-006).

## Contexto
A devolução é o momento em que se descobre a falta. Sem conferir, o hospital assume o risco.

## Decisão
- **Devolução:** nome de quem recebe, relação com o paciente (paciente, acompanhante, responsável legal, familiar), 4 últimos caracteres do documento e confirmação de que os itens foram conferidos um a um (sem isso → 400).
- **Valores no cofre:** só ao paciente ou ao responsável legal (409 `VALORES_SO_TITULAR`).
- **Divergência:** pode ser anotada e fica registrada.

## Consequências
- **Auditoria:** `devolver_pertences`, com indicação de divergência.
