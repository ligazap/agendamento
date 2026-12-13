---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, overbooking, absenteismo, faltas]
---
# ADR-148: Overbooking pelo risco de falta

## Contexto
Profissionais com muitas faltas perdem horários que outros pacientes poderiam usar. O encaixe já existia, mas sem critério: dependia da recepção. A confirmação ativa (ADR-143) já calcula o risco de falta de cada consulta.

## Decisão
- **Regra por profissional** (só o administrador):
  - até N overbookings por turno (manhã e tarde, de 1 a 5);
  - escore mínimo da consulta de referência (padrão 4);
  - taxa mínima de faltas do profissional nos últimos 90 dias (padrão 15%).
- **Referência:** consulta da grade, futura, não confirmada, com escore de risco a partir do mínimo.
  - Uma referência por overbooking ativo.
  - Referência confirmada não serve (409).
- **O overbooking:**
  - é um encaixe no mesmo horário e sala, para outro paciente, pelo núcleo da agenda;
  - guarda a referência, o escore e o turno;
  - não se altera (só SELECT e INSERT).
- **Sugestões do dia:** para cada profissional com regra, mostra:
  - a taxa de faltas;
  - se é elegível;
  - a ocupação dos turnos;
  - as consultas candidatas.
- **Resultado** (últimos 30 dias):
  - a referência faltou e o extra veio: vaga aproveitada;
  - os dois vieram: sobrecarga;
  - o extra faltou.
  - O acerto é o percentual de aproveitadas.
- **Limite:** o escore é uma regra simples (ADR-143). O limite por turno contém a sobrecarga quando o escore erra.

## Consequências
- **Migration 136:**
  - `overbooking_rules`, com índice único da regra ativa e gatilho que só deixa desativar;
  - `overbooking_bookings`, só com SELECT e INSERT.
  - RLS e política.
- **API:**
  - `GET /api/v1/overbooking?data=`;
  - `POST /overbooking/rules`, `/overbooking/rules/:id/deactivate` e `/overbooking`.
- **Aba "Overbooking"** (prefixo `ob`).
- **e2e 98zzzo.**
