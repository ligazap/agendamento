---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, tesouraria, caixa]
---
# ADR-688: Transferência entre caixas

## Contexto
Levar troco de um caixa a outro exigia uma sangria num turno e um suprimento no outro, sem ligação entre os dois. Se um lado esquecia, o fechamento acusava diferença.

## Decisão (migration 280)
- Quem envia registra o valor e o caixa de destino. O dinheiro só muda de gaveta quando o outro operador confirma que recebeu; aí a saída e a entrada são lançadas juntas.
- O destino pode recusar, e quem enviou (ou o admin) pode cancelar, sempre com motivo.
- Turno com transferência pendente não fecha, na origem nem no destino.
- O envio não passa do dinheiro da gaveta, contando o que já está pendente.
- Nos relatórios, a transferência fica à parte de sangrias e suprimentos, porque o dinheiro continua no hospital.

## Consequências
- A migration precisa ser aplicada **antes** de publicar o código: o fechamento do turno lê a tabela nova.
- Só dinheiro, e só entre turnos abertos.
