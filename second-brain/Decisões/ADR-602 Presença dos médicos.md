---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-602: Presença dos médicos

## Contexto
A recepção não sabia se o médico já tinha chegado; o atraso só aparecia quando o paciente reclamava.

## Decisão
- Tabela `professional_presence` (médico e dia, uma por dia): chegada e saída com quem registrou.
- `GET /professional-presence?dia=` (equipe): médicos com agenda no dia, o 1º e o último horário e a situação (presente, atrasado, saiu, aguardando, não veio); `POST {profissional_id, acao: chegada|saida}` (recepção e admin), só hoje (409 para repetição).

## Consequências
- O atraso leva ao Atraso do médico (ADR-564) e à remarcação, que já existem.
