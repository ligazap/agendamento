---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, gestao, relatorio]
---
# ADR-196: Previsão de demanda por especialidade

## Contexto
O mapa de ocupação (ADR-158) mostra a grade de hoje e das próximas semanas, mas não diz se a procura vai caber nela. A abertura de agenda é decidida tarde, quando a lista de espera já cresceu.

## Decisão
- **Relatório sem tabela nova**, por especialidade e tipo (consulta ou exame).
- **Procura semanal** das últimas N semanas completas (4 a 26; segunda a domingo no fuso do hospital): agendamentos criados (sem os remarcados, que voltam como novo agendamento) e entradas na lista de espera.
- **Projeção** das próximas semanas (1 a 8, a atual incluída) pela tendência linear (mínimos quadrados), nunca abaixo de zero. Tendência em alta ou queda quando a inclinação passa de 5% da média por semana.
- **Oferta:** vagas da grade ativa (minutos ÷ duração do horário, a partir de hoje) menos agendados e confirmados.
- **Saldo no horizonte:** vagas livres − procura prevista − lista de espera aguardando. Situação: falta (saldo negativo), apertado (procura ≥ 90% das livres) ou folga. A lista vem ordenada pelo saldo, com as faltas primeiro.

## Consequências
- **API:** `GET /api/v1/demand-forecast?tipo=&semanas=&horizonte=&especialidade_id=` (recepção, faturamento e admin).
- É uma estimativa simples: não considera sazonalidade, feriados nem bloqueios de agenda. Esses ficam no mapa de ocupação.
