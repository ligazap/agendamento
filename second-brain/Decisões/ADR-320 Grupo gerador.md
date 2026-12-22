---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, apoio, infraestrutura]
---
# ADR-320: Grupo gerador

## Contexto
Na queda de energia, o gerador precisa assumir em segundos; só testes regulares garantem isso.

## Decisão
- **Cadastro (admin):** nome único entre os ativos e a potência; só desativado.
- **Testes (equipe):**
  - sem carga, semanal (7 dias);
  - com carga, mensal (31 dias), com o tempo de transferência: até 10 segundos aprova;
  - falha exige a observação; combustível abaixo de 50% gera alerta.
- **Situação por gerador:** em dia, vencido ou reprovado; apto com os dois em dia.

## Consequências
- **Migration 224:** `generators` (`regra_so_desativa`), `generator_tests` (`so_insercao`).
- **API:** `GET/POST /api/v1/generators` (+`/:id/tests`, `/:id/deactivate`).
- **Aba "Grupo gerador"** (Apoio). e2e 98zzzzzzzzzzzx.
