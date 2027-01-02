---
tipo: decisao
status: aceita
data: 2027-01-02
projeto: "[[Croft]]"
tags: [adr, centro-cirurgico, paciente]
---

# ADR-738: Preparo físico e nutricional antes da cirurgia

## Contexto

O preparo para a cirurgia (ADR-721) confere exames, documentos e autorização. Ninguém acompanhava exercício, nutrição, respiração e cigarro nas semanas antes de uma cirurgia grande.

## Decisão

- Cirurgia grande: 3 horas ou mais, ou com UTI depois. Entra na fila quando está marcada para daqui a 7 dias ou mais.
- A equipe monta o plano, com as metas do profissional, ou dispensa com o motivo. O sistema não sugere carga nem dieta.
- Uma conversa por semana registra o que foi feito. Sintoma exige a conduta na hora. A adesão é a média das metas informadas.
- Avisos: 7 dias sem contato, sintoma na última conversa, perda de 5% do peso, menos da metade do plano, sem avaliação da nutrição, em risco nutricional, fuma e não está no programa.
- Nutrição, tabagismo e reabilitação são lidos das telas deles. Nada é registrado duas vezes.
- A data segue a cirurgia marcada. O plano termina com o resultado e, se houver, a caminhada de 6 minutos. Melhora: 20 metros ou mais.

## Consequências

- Os critérios de cirurgia grande e os limites dos avisos precisam do aval da equipe do hospital.
- Tabelas `prehab_plans` (só completa) e `prehab_checkins` (só inclusão). Cartão no prontuário e indicador `prehab` no Meu dia.
