---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, oncologia]
---

# ADR-714: Cuidador e luto

## Contexto

Quem cuida do paciente com câncer adoece junto, e a família some do hospital depois do óbito. Não havia onde registrar nem uma coisa nem outra. A escala mais conhecida de sobrecarga (Zarit) exige licença.

## Decisão

- Questionário próprio do Croft: oito perguntas de 0 a 4 e duas de sim ou não, com total de 0 a 100 (maior é mais pesado). Leve até 34, moderada até 59, alta a partir de 60.
- Vão para a revisão da equipe: sobrecarga alta, subida de 20 pontos ou mais, medo de machucar alguém ou a si e pedido de ajuda. O prontuário mostra a última avaliação em Cuidados.
- Luto: um acompanhamento por registro de óbito, com contatos aos 7 dias, 1, 3 e 6 meses e 1 ano. Aberto tarde, o último contato que passou fica para hoje.
- **Nenhuma mensagem sai sozinha:** quem liga é a equipe. Não atendeu, nova tentativa em 3 dias. Quem fala em morrer exige encaminhamento registrado, no servidor e no banco.
- O telefone do familiar é cifrado. A família pode recusar. Óbito anulado encerra o acompanhamento e cancela os contatos.

## Consequências

- O questionário não é validado: compara a pessoa com ela mesma e não substitui avaliação profissional. A tela diz isso.
- As faixas são do Croft e podem mudar com o uso; a versão do formulário fica gravada em cada resposta.
- Tabelas `caregiver_assessments`, `bereavement_followups` e `bereavement_contacts`.
