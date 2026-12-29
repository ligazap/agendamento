---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, compras, estoque]
---
# ADR-700: Previsão de compra

## Contexto
A sugestão de compra existia, mas só olhava o mínimo fixo: avisava depois que o item já tinha caído e repunha até o dobro do mínimo.

## Decisão
- A mesma sugestão passa a calcular: consumo médio das baixas de 90 dias (descarte não conta), o que a agenda já reservou no dia de cada atendimento, o prazo do fornecedor, os dias a cobrir, a validade dos lotes e o que já foi pedido.
- A cada dia vale o maior entre o consumo e a agenda, acumulados. Somar os dois contaria a mesma aplicação duas vezes.
- Diz quanto comprar, quando acaba e até quando pedir (o dia em que passaria do mínimo, menos o prazo).
- Prazo: o definido no item, senão a média das cinco últimas entregas, senão 7 dias.
- A regra antiga continua como piso: abaixo do mínimo, repõe pelo menos até o dobro.
- A farmácia marca os itens e muda as quantidades antes de pedir; o mínimo passa a ser editável, com um valor sugerido pelo consumo.

## Alternativas descartadas
- **Sazonalidade e modelos estatísticos**: com poucos meses de histórico, dariam uma precisão que não existe.
- **Pedido automático**: compra continua passando por gente.

## Consequências
- Migration 289. Item sem histórico segue a regra do mínimo. O histórico curto conta no mínimo como 30 dias.
