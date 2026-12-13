---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, indicadores, acesso]
---
# ADR-151: Indicadores de acesso à agenda

## Contexto
A gestão já mostra a ocupação da grade e as faltas do período, mas não responde à pergunta do acesso: em quantos dias um paciente novo consegue consulta? A primeira vaga livre engana, porque costuma ser a sobra de um cancelamento.

## Decisão
- **Terceira vaga livre:** dias até o terceiro horário livre, sem sobreposição, nos próximos 60 dias. É o indicador clássico de acesso ("third next available").
  - Vale para o procedimento de consulta mais agendado de cada profissional nos últimos 90 dias.
  - Na falta de agendamentos, vale o da grade.
- **Por semana** (as N últimas, de segunda a domingo, de 1 a 12) **e por profissional:**
  - ocupação da grade (minutos agendados ÷ minutos de grade);
  - faltas;
  - cancelamentos com menos de 24 h;
  - antecedência mediana entre a marcação e a consulta;
  - espera na recepção (chegada até a primeira chamada).
- **Vagas perdidas** = faltas + cancelamentos tardios: horários que dificilmente são reocupados.
- **Sem tabela:** tudo é calculado da agenda, da grade e do painel de chamada.
- **Acesso:** recepção, faturamento e administração.

## Consequências
- **API:** `GET /api/v1/access-indicators?semanas=&profissional_id=`.
  - Uma busca de horários por profissional, para a terceira vaga.
- **Aba "Acesso à agenda"** (prefixo `ax`).
- **e2e 98zzzr.**
