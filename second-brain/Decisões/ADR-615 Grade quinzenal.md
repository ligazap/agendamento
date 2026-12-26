---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-615: Grade quinzenal

## Contexto
A grade (ADR-605) só repetia toda semana; médicos que atendem sábado sim, sábado não precisavam de bloqueios manuais.

## Decisão
- Coluna `schedule_templates.week_interval` (1 a 4) e a função `grade_semana_ok(inicio, intervalo, dia)`: a semana conta do início da vigência. Toda geração de vagas a partir da grade usa a função (busca, agenda do dia, substituição, ocupação, mapa de calor, previsão de demanda, acesso).
- O assistente pede a repetição e a prévia mostra as próximas datas. Dois blocos quinzenais em semanas alternadas na mesma sala não se sobrepõem.

## Consequências
- A função é IMMUTABLE, com search_path fixo, executável só pelos papéis do app.
