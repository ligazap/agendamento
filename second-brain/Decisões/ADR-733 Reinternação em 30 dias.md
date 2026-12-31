---
tipo: decisao
status: aceita
data: 2026-12-31
projeto: "[[Croft]]"
tags: [adr, internacao, qualidade]
---

# ADR-733: Reinternação em 30 dias

## Contexto

A volta ao hospital logo depois da alta é um dos principais sinais de qualidade da internação. O sistema guardava entradas e altas, mas não as ligava.

## Decisão

- Internação é o leito ocupado, do registro da entrada ao da alta. Nova internação do mesmo paciente em até 30 dias é reinternação.
- Volta em menos de 4 horas continua a mesma internação. Alta por óbito fica fora da conta.
- A taxa é do mês da alta. Enquanto os 30 dias não passam, o mês aparece "em formação".
- A equipe analisa cada volta: planejada, ligada à anterior (com a causa e se dava para evitar) ou sem relação. Até a análise, conta como não planejada.
- Ao internar, o sistema avisa se o paciente teve alta há até 30 dias.
- Quem conta, no contato pós-operatório (ADR-731), que ficou internado em outro hospital aparece em separado.

## Consequências

- Só enxerga as internações deste hospital; as de fora dependem do contato e não entram na taxa.
- Vale a última análise, e as anteriores ficam guardadas. Tabela `readmission_reviews`, só com inclusão. Indicador `reinternacao` no Meu dia.
