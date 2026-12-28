---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, tesouraria, caixa, relatorio]
---
# ADR-684: Caixa por período

## Contexto
A tela do Caixa (ADR-042) mostra um dia. O Conceive tem relatórios por período, por profissional e por forma de pagamento, e listas de sangrias e entradas.

## Decisão
- `GET /api/v1/cash/period` (faturamento e admin), até 93 dias, com filtro por caixa, profissional e forma.
- Totais por forma, profissional e operador. Líquido = recebimento + adiantamento − estorno − devolução. Sangria e suprimento ficam à parte, porque só mudam a gaveta.
- Os movimentos contam pela data deles, no fuso do hospital; os turnos, pela data de abertura.
- A recepção não acessa: veria o esperado antes do fechamento cego.

## Fora desta decisão
- **Reabrir caixa e baixa retroativa** existem no Conceive, mas quebram o fechamento cego e a conferência por outra pessoa. Dependem de uma decisão do hospital sobre quem autoriza.

## Consequências
- Sem migration. A lista mostra os 500 movimentos mais recentes; os totais contam todos.
