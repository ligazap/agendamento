---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, agenda, gestao]
---
# ADR-705: Simulador de agenda

## Contexto
Abrir turno, lançar férias ou mudar a duração da consulta só mostrava o efeito depois de feito.

## Decisão
- Três cenários: novo turno, férias e mudança de duração. Mostra vagas e livres antes e depois, semana a semana, e os pacientes afetados; nas férias, os colegas da especialidade com vaga; no turno, a fila de espera.
- Simular só lê. Aplicar usa os serviços que já existiam (grade e bloqueio), com as mesmas permissões e regras. Sem tabela nova.
- A simulação leva um código de conferência: se a grade, os bloqueios ou os marcados mudarem, aplicar é recusado e é preciso simular de novo.
- Aplicar nunca desmarca ninguém: os afetados ficam na lista para a equipe remarcar.

## Consequências
- A vaga é o intervalo da grade: um procedimento mais longo ocupa mais de uma.
