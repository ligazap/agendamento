---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, ocupacao, indicadores]
---
# ADR-158: Mapa de ocupação da agenda

## Contexto
Os indicadores hospitalares (gestão) mostram a ocupação total do período, e os indicadores de acesso (ADR-151) a mostram por semana. Para redistribuir a grade (abrir horário, trocar turno, concentrar encaixes) faltava ver em que dia da semana e hora a agenda fica cheia ou ociosa.

## Decisão
- **Mapa de calor** dia da semana × hora, calculado da grade e dos agendamentos, sem tabela nova.
  - **Capacidade:** minutos de grade ativa em cada hora.
  - **Ocupação:** minutos dos agendamentos iniciados na hora, mais o número de agendamentos e de faltas. A célula ocupada sem grade aparece como "fora da grade" (encaixe).
- **Período:**
  - **Últimas N semanas** (até ontem): conta o realizado e o em atendimento; as faltas ficam à parte.
  - **Próximas N semanas:** conta o agendado e o confirmado, para ver onde ainda há vaga.
- **Filtros:** tipo (consulta, exame, infusão) e profissional.
- **Destaques:** as 5 horas mais cheias e as 5 mais ociosas (com pelo menos 30 min de grade), e a ocupação por profissional.

## Consequências
- **API:** `GET /api/v1/occupancy-map?tipo&periodo&semanas&profissional_id` (recepção, faturamento e administrador).
- **Aba "Mapa de ocupação"** (prefixo `mo`).
- **e2e 98zzzy.**
