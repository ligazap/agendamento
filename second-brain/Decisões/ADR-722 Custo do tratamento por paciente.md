---
tipo: decisao
status: aceita
data: 2026-12-30
projeto: "[[Croft]]"
tags: [adr, financeiro]
---

# ADR-722: Custo do tratamento por paciente

## Contexto

Os custos por absorção (ADR-036) e a margem por convênio (ADR-074) usam o custo padrão do procedimento. Não dava para saber quanto custou o tratamento de um paciente.

## Decisão

- Custo de cada atendimento realizado: o material baixado do estoque para ele, ao custo médio de compra, mais o custo indireto do centro por atendimento no mês (ADR-036).
- A quimioterapia oral entregue para casa entra pelo número de comprimidos.
- Receita: conta mais coparticipação, menos a glosa perdida. Recebido e a receber aparecem à parte. Resultado é receita menos custo.
- Agrupa por tratamento: protocolo de quimioterapia, radioterapia, cirurgia, exames, consultas e outras medicações.
- Períodos de até 12 meses. O padrão são os seis últimos meses fechados. Planilha com os mesmos filtros.
- Só faturamento e administrador. A consulta de um paciente fica na auditoria.

## Consequências

- Só leitura, sem tabela nova.
- O número depende do cadastro: sem centro de custo, rateio ou preço de compra, o custo sai menor. A tela lista o que falta.
- Difere da margem por convênio, que usa o material padrão do procedimento e não o que foi baixado.
- Com filtro de convênio, a quimioterapia oral não entra, porque a entrega não tem conta.
