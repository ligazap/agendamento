---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, farmacia, seguranca]
---
# ADR-675: Alergia, repetição e interação na prescrição

## Contexto
A prescrição de quimioterapia já conferia as alergias do prontuário, mas a receita do consultório e a prescrição de horário da enfermagem não conferiam nada. Também não havia lista de interações no sistema.

## Decisão (migration 274)
- **Conferência** (`src/services/segurancaPrescricao.ts`) antes de gravar a receita e a prescrição de horário:
  - exige justificativa (409 `ALERTA_DE_PRESCRICAO`): alergia ativa que casa com o nome ou com um grupo; interação contraindicada ou grave; o mesmo medicamento repetido no documento ou ainda em uso no mesmo lugar;
  - só avisa: interação moderada, mesmo grupo, repetido em outro lugar, receita sem duração ou a 7 dias do fim (renovação) e alergias não verificadas.
- **Em uso**: prescrição de horário ativa, receita vigente, última conciliação concluída, quimioterapia validada em 30 dias e quimioterapia oral ativa.
- **Regras da farmácia** (`drug_groups`, `drug_interactions`): nascem "em revisão" e só valem depois de validadas, uma a uma. O sistema traz uma lista inicial opcional para revisão. Regra validada não muda: inativa e cadastra outra.
- **Justificativa** (`prescription_overrides`): alertas mostrados, texto, autor e hora, só de inserção. Aparece no aprazamento e no painel "Alergias e interações".
- Não há bloqueio sem saída: em casos como a dessensibilização, o médico precisa poder prescrever, com registro.

## Consequências
- **Antes de usar em produção, a farmácia precisa validar os grupos e as interações.** Até lá, só valem a alergia pelo próprio nome e a repetição; a alergia a penicilina não alerta na amoxicilina.
- A comparação é pelo nome digitado (sem dose, forma e sal). Nome comercial só casa se estiver num grupo. A conferência ajuda, não substitui o farmacêutico. Nada pago (ADR-006).
