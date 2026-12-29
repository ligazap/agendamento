---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, oncologia]
---

# ADR-719: Aproveitamento de frascos na quimioterapia

## Contexto

Cada bolsa era preparada sem o sistema dizer se dois pacientes do dia podiam dividir o frasco, e a sobra descartada não era medida.

## Decisão

- A farmácia informa, por item do estoque, quanto tem o frasco, por quantas horas ele vale aberto e o preço (opcional). O sistema não traz esses números prontos.
- O plano do dia soma as doses por item: quantos frascos abrir preparando tudo junto e quantos seriam um paciente por vez. Sem prescrição, usa a última dose do paciente e marca como previsão.
- A abertura cria um saldo com validade. A bolsa tira a dose do frasco aberto do mesmo lote, começando pelo que vence antes, e pode sair de mais de um.
- A sobra é usada ou descartada com motivo. O saldo nunca fica negativo.
- Nas duas semanas seguintes, o sistema mostra dias com até 2 de distância que, juntos, poupam frasco. Só sugere: remarcar é decisão da equipe.

## Consequências

- Não mexe no estoque do hospital, que segue pela conferência e pelos lotes de sempre.
- A ligação da bolsa ao frasco é um passo a mais da farmácia. A manipulação não foi alterada.
- A economia é a diferença entre os frascos que as bolsas pediriam uma por vez e os abertos. Bolsa sem ligação não entra na conta.
- A validade depois de aberto depende da técnica e do local de preparo. A responsabilidade do número é da farmácia.
- Tabelas `vial_settings`, `vial_openings` e `vial_uses`. Indicador `frascos` no Meu dia.
