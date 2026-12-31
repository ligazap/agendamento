---
tipo: decisao
status: aceita
data: 2026-12-31
projeto: "[[Croft]]"
tags: [adr, centro-cirurgico, indicadores]
---

# ADR-732: Aproveitamento do centro cirúrgico

## Contexto

O mapa mostrava o dia, mas ninguém via quanto da sala era usado, por que a manhã começava tarde nem por que cirurgias caíam na véspera.

## Decisão

- Tela do mês contra o anterior, com as medidas usuais: ocupação sobre a grade, pontualidade da primeira cirurgia (tolerância de 15 minutos), troca entre cirurgias, suspensões e tempo além da grade.
- Entrada na sala é o início do atendimento. Saída é o envio à recuperação; sem ele, a última fase da cirurgia segura; sem as duas, o fim do atendimento.
- Cirurgia sem saída confiável (mais de 16 horas) entra na ocupação pelo tempo previsto e fica fora das medidas de tempo. A tela diz quantas foram medidas.
- Intervalo acima de 90 minutos é horário vago, não troca de sala.
- Suspensa é a cancelada, remarcada ou com falta a partir da véspera.
- A equipe registra o motivo do atraso e da suspensão numa lista fixa. Vale o último registro.
- Com 5 cirurgias medidas ou mais e diferença de 20%, a tela sugere o tempo de sala a prever.

## Consequências

- Nada é recalculado na agenda: a sugestão é para quem cuida da grade.
- Tabela `surgery_delays`, só com inclusão.
