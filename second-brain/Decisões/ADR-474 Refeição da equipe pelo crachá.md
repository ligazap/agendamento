---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, refeitorio]
---
# ADR-474: Refeição da equipe pelo crachá

Parte da leva 14 de melhorias (ADR-470 a ADR-479): voluntariado, refeitório da equipe e empréstimo de itens. Nada pago nem externo (ADR-006).

## Contexto
O refeitório controlava refeições em papel, com repetições e sem saber quantas preparar.

## Decisão
- **Registro:** pelo código do crachá funcional (ADR-456), que precisa estar ativo e na validade.
- **Horários:** a refeição é definida pela hora local:
  - café 06:00–09:30;
  - almoço 11:00–14:30;
  - jantar 17:30–20:30;
  - ceia 00:00–03:00.
  Fora deles → 409.
- **Limite:** uma de cada por dia por crachá, também garantido no banco.
- **Tela:** campo grande; o resultado aparece em verde ou vermelho e o campo volta a ficar pronto para o próximo.
- **Tabela** `staff_meals`.

## Consequências
- **Acesso:** o registro comum é de toda a equipe e não gera auditoria (volume alto).
