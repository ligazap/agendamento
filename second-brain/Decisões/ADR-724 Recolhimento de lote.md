---
tipo: decisao
status: aceita
data: 2026-12-30
projeto: "[[Croft]]"
tags: [adr, farmacia, seguranca]
---

# ADR-724: Recolhimento de lote

## Contexto

Quando a Anvisa ou o fabricante recolhe um lote, o hospital precisa saber na hora onde ele está e quem recebeu. O sistema já fazia isso para o contraste (ADR-287). Para medicamento, vacina e quimioterapia, a busca era manual, em telas diferentes.

## Decisão

- A busca pelo lote olha o estoque, as vacinas, a quimioterapia oral, as bolsas manipuladas e os implantes. "ab-12 3" e "AB123" são o mesmo lote. A farmácia escolhe quais produtos fazem parte do alerta, porque dois produtos podem ter o mesmo número.
- Abrir o recolhimento zera o saldo do lote por um movimento de descarte e guarda a quantidade separada. Assim nenhuma consulta de saldo precisou mudar.
- O lote recolhido não entra no estoque, nem pela contagem, e não pode ser manipulado, aberto, dispensado, aplicado ou administrado. A trava compara o lote e a primeira palavra do nome do produto.
- O implante aparece na lista de quem recebeu, mas não tem trava: a descrição cirúrgica registra o que já foi implantado e não pode ser impedida.
- A lista de quem recebeu é calculada dos registros. Cada contato é uma linha nova; vale o último. "Não atendeu" continua pendente.
- Encerrar exige o destino do lote, o descarte das bolsas prontas e os pacientes avisados, ou a confirmação de encerrar com pendentes. "Liberado" devolve o saldo ao estoque.
- Farmácia e administrador abrem e encerram; recepção também registra contato; faturamento não vê.

## Consequências

- Saída sem paciente (home care, setor) aparece à parte, porque o registro não diz quem recebeu.
- Saída antiga sem lote gravado não é encontrada.
- O contraste continua na tela dele, com a reação por exame.
