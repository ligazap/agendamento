---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, tesouraria, caixa, controle-interno]
---
# ADR-690: Reabrir turno de caixa

## Contexto
O turno fechado (ADR-042) não tinha volta. Um recebimento esquecido ou uma contagem errada virava uma diferença permanente. O Conceive permite reabrir. O responsável pelo hospital definiu que só o admin autoriza.

## Decisão
- `POST /api/v1/cash/sessions/:id/reopen`: só o admin, com motivo de pelo menos 10 letras.
- O turno fechado ou conferido volta a aberto para o mesmo operador, com o mesmo troco e os mesmos movimentos. A contagem e a conferência são refeitas.
- A contagem e a conferência anteriores ficam na auditoria, que não se altera, e aparecem no turno depois do novo fechamento. Com o turno aberto elas não aparecem, para a nova contagem continuar cega.
- Não reabre se o operador ou o caixa já tiverem outro turno aberto.

## Consequências
- Sem migration.
- O que for lançado depois da reabertura tem a data do lançamento, não a do turno original.
