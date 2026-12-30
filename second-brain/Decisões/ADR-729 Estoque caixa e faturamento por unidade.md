---
tipo: decisao
status: aceita
data: 2026-12-30
projeto: "[[Croft]]"
tags: [adr, unidades, estoque, caixa, faturamento, tiss]
---

# ADR-729: Estoque, caixa e faturamento por unidade

## Contexto

A etapa 1 (ADR-727) separou salas, leitos, agenda e acesso. Estoque, caixa e faturamento ainda somavam o hospital inteiro: a agenda de uma unidade contava com material que estava em outra.

## Decisão

- **Estoque:** o lote é de uma unidade e não muda de unidade. O saldo é a soma dos lotes. O que já existia fica na principal. O total do item continua sendo o do hospital, e `inventory_saldo` responde pelo que a pessoa está vendo.
- **Consumo:** a reserva e a baixa saem da unidade da sala do atendimento. A busca de horários confere o saldo de cada unidade.
- **Mínimo:** vale o do item, a não ser que a unidade tenha o seu (`inventory_branch_mins`).
- **Contagem, compra e frasco aberto** são de uma unidade. A compra recebida entra na unidade do pedido.
- **Controlados (Portaria 344):** um livro por unidade, com numeração e saldo próprios. As linhas antigas são da principal.
- **Transferência:** pedido, envio e recebimento (`TE-AAAA-NNNNNN`). Envia quem acessa a origem, recebe quem acessa o destino. O que está a caminho não conta no saldo de nenhuma. Não sai o reservado, o vencido nem o recolhido. Se chega menos, entra tudo no destino e o que faltou sai como descarte, com o motivo. Os movimentos são `envio` e `recebimento`, que não contam como consumo nem como compra.
- **Recolhimento de lote** vale para todas as unidades de uma vez.
- **Caixa:** cada caixa é de uma unidade. Só abre turno quem a acessa. O caixa por período mostra o total de cada uma.
- **Faturamento:** contas, glosas, auditoria, devedores e painel seguem a unidade do atendimento. O lote TISS é de uma unidade só e leva o CNES e o CNPJ dela, se houver.
- Quem vê mais de uma unidade e não escolheu no topo informa a unidade no formulário (`ESCOLHA_A_UNIDADE`). Com uma unidade só, nada muda.

## Consequências

- Continuam do hospital inteiro: faturamento do SUS (APAC, BPA e AIH), contas a pagar, bancos, conciliação de cartões, fluxo de caixa, contabilidade, custos, margem por convênio, honorários, DMED e vacinas.
- A NFS-e sai pelo CNPJ do hospital. Se a unidade tem CNPJ próprio, a simulação avisa. Emitir por unidade exige inscrição municipal e certificado de cada uma.
- Com "Todas as unidades" no topo, a situação do item compara a soma com o mínimo do item. Para ver a falta de uma unidade, escolha-a no topo.
- O nome do caixa não se repete entre unidades.
- Uma unidade com saldo, transferência, compra, contagem ou caixa em aberto não pode ser desativada.
- O painel que compara as unidades é a etapa 3.
