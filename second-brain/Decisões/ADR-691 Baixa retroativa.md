---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, financeiro, particular, controle-interno]
---
# ADR-691: Baixa retroativa de pagamento particular

## Contexto
O pagamento só podia ser registrado com a data de hoje. Um PIX recebido na semana passada entrava no dia errado no fluxo de caixa, na contabilidade e na conciliação. O responsável pelo hospital definiu que só o admin autoriza.

## Decisão
- `POST /api/v1/financial/:id/backdated-payment`: só o admin, com data, forma e motivo de pelo menos 10 letras.
- Vale para um dia anterior a hoje, até 365 dias atrás. Competência fechada na contabilidade impede.
- O pagamento não entra em turno nenhum: aparece no dia em que ocorreu, em "fora do caixa", marcado como baixa retroativa, com autor e motivo. No cartão, a venda e a previsão de crédito contam dessa data.
- `POST /api/v1/financial/:id/backdated-payment/undo` desfaz a baixa errada. Conciliação no banco, NFS-e emitida, cartão já creditado e competência fechada impedem.

## Alternativas descartadas
- **Lançar num turno antigo já fechado**: mudaria uma contagem conferida. Se o dinheiro ficou na gaveta, o caminho é reabrir o turno (ADR-690).

## Consequências
- Sem migration: a marca vem da auditoria.
- Uma baixa em ano anterior muda a DMED daquele ano: se já foi entregue, é preciso retificar.
