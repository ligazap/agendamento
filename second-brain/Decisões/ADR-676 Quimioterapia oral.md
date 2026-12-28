---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, oncologia, farmacia]
---
# ADR-676: Quimioterapia oral

## Contexto
O sistema cuidava só da infusão. O paciente que leva o comprimido para casa não tinha controle de entrega, de sobra, de adesão nem ligação de acompanhamento.

## Decisão (migration 275)
- **Tratamento** (`oral_chemo_treatments`): medicamento, comprimido, dose, dias de uso, ciclo e ciclos previstos. O esquema não muda: ajuste de dose encerra e abre outro. Confere alergia, repetição e interação (ADR-675); com protocolo, exige o consentimento assinado (ADR-122).
- **Entrega** (`oral_chemo_dispensings`), pela farmácia: só com a sobra do ciclo anterior contada, no máximo 7 dias antes do ciclo, sem avaliação médica pendente e com lote que não vença no uso. Com item de estoque, baixa daquele lote.
- **Contagem e adesão**: (entregues − devolvidos) ÷ previstos até o dia. Fora de 80% a 105%, exige o motivo. Se o paciente não trouxe a sobra, fica sem adesão, com o motivo. A sobra é resíduo quimioterápico e não volta ao estoque.
- **Ligações** (`oral_chemo_calls`): dias 3 e 10 no 1º ciclo e dia 10 nos outros. Sintoma grau 3 ou mais, ou neutropenia febril, abre avaliação médica, que trava a próxima entrega até o médico decidir manter ou suspender.
- Entra na linha do tempo do prontuário. Plano Hospitais Oncológicos.

## Consequências
- **A oncologia e a farmácia precisam confirmar a faixa de adesão, os dias das ligações e o grau que trava a entrega.** São constantes em `src/services/quimioOral.ts`.
- O sistema não liga nem manda mensagem sozinho: lista as ligações do dia. Nada pago (ADR-006).
