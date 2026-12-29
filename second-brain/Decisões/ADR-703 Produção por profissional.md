---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, gestao, faturamento]
---
# ADR-703: Produção por profissional

## Contexto
Honorários, pontualidade, ocupação e margem existiam em telas separadas. Faltava ver, por médico, o mês inteiro e se melhorou ou piorou.

## Decisão
- Uma tela só de leitura (faturamento e administrador), sem tabela nova: realizados, faltas, tempo mediano, receita prevista, recebido e repasse, com o mês anterior ao lado.
- No mês em andamento, o anterior é cortado no mesmo dia. O repasse é do mês inteiro e não entra na comparação.
- Falta em % é sobre realizados mais faltas: quem cancelou avisou. Tempo usa a mediana e ignora atendimento de menos de 1 minuto (baixa direta), como na pontualidade.
- Receita usa a mesma conta da margem por convênio; repasse, as regras de honorários (apurado e a apurar).
- Detalhe por procedimento, por convênio e dos últimos seis meses.

## Consequências
- Quem não inicia e finaliza o atendimento no sistema aparece sem tempo.
- O número mede volume, não qualidade: não serve sozinho para avaliar o profissional.
