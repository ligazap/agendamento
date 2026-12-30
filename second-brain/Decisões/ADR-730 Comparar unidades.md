---
tipo: decisao
status: aceita
data: 2026-12-30
projeto: "[[Croft]]"
tags: [adr, unidades, indicadores, gestao]
---

# ADR-730: Comparar unidades

## Contexto

As etapas 1 e 2 (ADR-727 e ADR-729) deram a cada unidade a sua agenda, estoque, caixa e faturamento. Para saber qual vai bem, o gestor ainda trocava a unidade no topo e anotava os números.

## Decisão

- Tela "Comparar unidades", em Gerencial, para faturamento e administrador. Só leitura, sem tabela nova.
- Um mês por vez, contra o anterior. No mês em andamento, o anterior é cortado no mesmo dia (regra da ADR-703).
- As contas são as das outras telas, no mesmo código sempre que possível: atendimento e receita da Produção por profissional, ocupação dos Indicadores, caixa do Caixa por período, glosa do Painel do Faturamento. O teste confere que os números são iguais.
- Aparecem todas as unidades que a pessoa acessa, mesmo com uma escolhida no topo. Quem acessa parte delas vê o conjunto só dessas.
- "Precisa de atenção" aponta diferença grande e com volume: faltas 5 pontos acima do conjunto (mínimo de 20 atendimentos), ocupação da agenda 15 pontos abaixo, queda de 20% nos atendimentos (mínimo de 20 no anterior) e glosa 5 pontos acima (mínimo de 10 contas). Não há ranking.
- Linha sem número em nenhuma unidade não aparece: clínica sem leito não vê ocupação de leitos.
- Indicadores, mapa de ocupação, NPS e painel por área passam a seguir a unidade escolhida no topo.

## Consequências

- Não há margem nem lucro por unidade: custos, contas a pagar e honorários são do hospital inteiro.
- O estoque é o de hoje, qualquer que seja o mês escolhido.
- O paciente atendido em duas unidades conta uma vez no conjunto, então a soma das colunas pode passar do total.
- Produção por profissional continua do hospital inteiro, porque o repasse dela é por profissional.
