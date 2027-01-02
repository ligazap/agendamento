---
tipo: decisao
status: aceita
data: 2027-01-02
projeto: "[[Croft]]"
tags: [adr, centro-cirurgico, estoque]
---

# ADR-737: Material por cirurgia

## Contexto

O procedimento já reservava alguns itens fixos e os baixava quando a cirurgia era realizada. Não havia lista por cirurgião, separação nem registro do que foi usado de verdade.

## Decisão

- Lista padrão por procedimento. Com cirurgião, ela vale no lugar da geral. Mudar a lista grava outra e guarda a anterior. Farmácia e administração gravam.
- Entram insumo, kit, medicamento comum e material especial. Controlado, quimioterápico, contraste e radiofármaco ficam nos fluxos deles.
- Antes da cirurgia, a equipe separa pela lista, e a tela avisa o que não tem saldo na unidade. Separar de novo guarda a separação anterior. Cirurgia que não aconteceu pede a devolução.
- Com a cirurgia realizada, a equipe confere usado e aberto sem usar. O sistema compara com o que já foi baixado: o gasto a mais é baixado, e a sobra volta ao mesmo lote.
- Prótese e material especial aparecem na lista, mas saem do estoque pela descrição cirúrgica, para não baixar duas vezes.
- A comparação olha 180 dias e sugere mudança a partir de 5 cirurgias conferidas da mesma lista. A sugestão não altera a lista.

## Consequências

- Sem saldo, a conferência grava o uso, baixa o que existe e avisa quanto faltou. O estoque é acertado na tela dele.
- Lote recolhido não volta ao estoque (ADR-724).
- Cirurgia feita sem separação não entra na conferência nem na comparação.
- Tabelas `surgery_material_lists`, `surgery_material_list_items`, `surgery_material_kits` e `surgery_material_kit_items`. Indicador `material_cirurgia` no Meu dia.
