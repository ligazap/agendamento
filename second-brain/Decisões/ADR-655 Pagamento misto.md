# ADR-655 — Pagamento misto (várias formas numa transação)

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** — (sem migration)

## Contexto
No caixa (ADR-042), o recebimento particular aceitava **uma** forma por atendimento (`receber` → `pagarRegistro`, com `forma` em dinheiro/pix/cartão). Na prática o paciente às vezes divide: "R$ 100 no Pix, R$ 300 em espécie e R$ 200 no cartão". Faltava quitar um atendimento com mais de uma forma numa só transação.

## Decisão
- `receberSchema` ganha `pagamentos`: lista de 2 a 3 linhas (uma por forma, formas distintas), cada uma com `valor` e, no dinheiro, `valor_entregue` (troco); no cartão, os dados da maquininha. A forma única antiga continua valendo (compatível).
- `pagarRegistroMisto`: a soma das linhas tem de bater com o valor do atendimento; cada linha vira um `cash_movements` de recebimento (e, no cartão, uma venda/recebível). Status vai a `particular_pago`; a auditoria guarda a quebra por forma.
- `estornar` passa a reverter **todas** as linhas vivas de recebimento do atendimento (o misto tem mais de uma): checa dinheiro na gaveta pela soma das linhas em espécie e cancela a venda do cartão uma vez.
- UI: Caixa › Receber ganha a opção **Misto**, que pede o valor de cada forma e confere a soma.

## Segurança
Sem tabela nova; usa `cash_movements`/`card_receivables` com os grants e a RLS de 042/082. Recebimento e estorno auditados. O estorno mantém as travas: conciliação bancária, NFS-e e cartão já recebido.

## Alternativas
- Vários recebimentos avulsos no mesmo atendimento: recusado — não garantia a soma = valor nem o estorno conjunto.
- Até uma linha por forma (máx. 3): escolhido por casar com o caso real e simplificar cartão e estorno (uma venda por atendimento).
