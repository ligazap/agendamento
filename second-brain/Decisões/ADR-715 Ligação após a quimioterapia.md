---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, oncologia]
---

# ADR-715: Ligação após a quimioterapia

## Contexto

Os efeitos da quimioterapia costumam aparecer em casa, nos primeiros dias. O diário de sintomas (ADR-105) depende de o paciente escrever, e a quimioterapia oral já tinha a sua ligação. A infusão não tinha.

## Decisão

- Cada infusão realizada pede uma ligação da enfermagem entre 24 e 72 horas depois do término. A lista é calculada da agenda; nada é gerado antes.
- Infusões separadas por menos de 72 horas pedem uma ligação só, depois da última. Falecido e internado ficam fora; com a alta, quem ainda está nos 7 dias volta para a lista.
- O roteiro usa os dez sintomas do diário, a temperatura e três orientações. A resposta vira um relato da equipe: o sinal de alarme entra na fila de Sintomas, com o mesmo prazo, e a tela oferece registrar a conduta na hora.
- "Sem contato" só depois de três tentativas. "Dispensada" exige explicação. Cada infusão fecha uma vez.
- Depois de 7 dias, a ligação sai da lista e conta como não feita.

## Consequências

- Nenhuma mensagem sai sozinha: quem liga é a equipe.
- O indicador do mês olha as infusões de 7 a 37 dias atrás, para não mudar depois de lido. Dispensadas e quem está internado na hora da conta ficam fora dele.
- Tabela `chemo_calls`, só com inclusão. Indicador `ligacao_quimio` no Meu dia da recepção e do admin.
