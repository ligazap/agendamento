---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, hotelaria, uniformes]
---
# ADR-468: Ficha de uniformes para o desligamento

Parte da leva 13 de melhorias (ADR-460 a ADR-469): pertences do paciente, achados e perdidos e uniformes. Nada pago nem externo (ADR-006).

## Contexto
No desligamento, o RH precisa saber se a pessoa ainda tem peças do hospital.

## Decisão
- **Ficha:** `GET /belongings/uniforms/person?pessoa=` traz as peças pendentes, o total e se a pessoa pode ser desligada, mais o histórico.
- **Tela:** lista as pessoas com uniforme em uso, agrupadas, com a ficha a um clique.

## Consequências
- **Acesso:** consulta de toda a equipe.
