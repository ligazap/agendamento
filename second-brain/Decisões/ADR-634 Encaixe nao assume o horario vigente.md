# ADR-634 — Encaixe não assume o horário vigente

## Contexto
Ao registrar um encaixe na agenda do dia (ADR-533), um encaixe cujo horário coincidia
com um slot da grade, ou que cruzava a borda de dois slots, aparecia como ocupante do
slot e ainda criava uma linha fantasma "continua" no slot seguinte. Na prática o encaixe
"assumia" ou cobria o horário vigente, em vez de ser apenas uma vaga a mais.

## Decisão
Na montagem da grade do dia (`src/services/agendaDia.ts`), o agendamento com
`subtype = 'encaixe'` é excluído do casamento com os slots da grade: ele nunca ocupa um
horário da grade nem vira "continuação". O encaixe cai sempre no laço de fora da grade e
entra como **uma vaga a mais** (`fora_da_grade: true`), já ocupada, no seu horário real.

Com isso:
- o horário da grade segue com a sua situação original (livre, ou o agendamento vigente);
- o encaixe aparece uma única vez, como linha extra marcada "encaixe";
- os totais seguem coerentes: `vagas = livres + ocupadas + bloqueadas + reservadas`,
  com o encaixe somando uma vaga ocupada a mais.

Sem mudança de banco, de API ou de interface (a grade já sabia desenhar a linha
`fora_da_grade`). É uma correção de montagem da grade.

## Consequências
- O encaixe não substitui nem cobre o agendamento vigente; é um horário extra.
- Guardado no e2e (seção 98zzzzzzzzf): encaixe no horário de um agendamento vigente
  entra como vaga a mais (fora da grade), sem assumir nem virar continuação, e o vigente
  permanece.
