---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, obras]
---
# ADR-484: Obra com classe ICRA

Parte da leva 15 de melhorias (ADR-481 a ADR-490): prestadores terceirizados, obras com avaliação de risco de infecção (ICRA) e capelania. Nada pago nem externo (ADR-006). Migration 240.

## Contexto
Obra e reforma em hospital espalham poeira e esporos de fungos (Aspergillus), perigosos para pacientes imunossuprimidos, como os oncológicos. A avaliação de risco de controle de infecção (ICRA) define as barreiras.

## Decisão
- **Tabela:** `works` (código OB-NNNNNN, título, local, tipo A a D, grupo de risco da área, classe, medidas, empresa, período previsto, situação).
- **Classe:** matriz tipo da obra x grupo de risco (baixo, médio, alto, altíssimo); onde a matriz original indica III/IV, adota-se IV (o lado seguro).
- **Medidas:** lista cumulativa por classe (de "minimizar poeira" a "antecâmara" e "troca de roupa da equipe").
- **Prévia:** `GET /site-ops/works/icra` mostra a classe e as medidas antes de abrir.

## Consequências
- Obra não começa no passado; período de até 2 anos.
- Classes I e II nascem liberadas.
