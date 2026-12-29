---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, oncologia, portal]
---
# ADR-711: Qualidade de vida do paciente

## Contexto
- Havia sintomas e distress, mas não a visão do dia a dia do paciente ao longo dos ciclos. Os questionários conhecidos (EORTC, FACT) pedem licença.

## Decisão
- **Questionário próprio:** 8 perguntas em 4 temas (corpo, dia a dia, emoções, convívio) e uma nota geral. **Não é instrumento validado**: compara o paciente com ele mesmo, e a tela diz isso.
- **Pontuação:** 0 a 100 por tema e no total, maior é melhor.
- **Piora:** queda de 15 no total ou 25 num tema contra a resposta anterior, ou total abaixo de 40. Entra na fila da equipe, que registra a conduta uma vez.
- **Portal:** quem está em quimioterapia ou radioterapia (180 dias) ou já respondeu, uma vez por semana, com o aviso de urgência.
- **Ciclo:** cada resposta guarda o ciclo da última infusão. A curva fica na tela e na aba Cuidados do prontuário.

## Consequências
- Migration 296 (`quality_of_life_answers`). A resposta não muda depois de gravada.
- Os cortes da piora são escolha do Croft, para a equipe rever com o uso.
