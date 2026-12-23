---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, calor]
---
# ADR-380: Mapa de calor da agenda

Parte da leva 5 de melhorias de interface (ADR-380 a ADR-389). Nada pago nem externo (ADR-006).

## Contexto
Para montar escalas e abrir encaixes, a gestão não via em que dias e horas a agenda costuma lotar.

## Decisão
- **Rota:** `GET /agenda/mapa-calor?dias=` (equipe, 7 a 365 dias, padrão 90; filtro por tipo) agrupa os atendimentos não cancelados por dia da semana e hora, no fuso do hospital, com as faltas.
- **Tela:** botão "Horários de pico" na agenda e busca geral: uma grade dia × hora com cor proporcional ao volume e o pico em destaque.

## Consequências
- **Só contagens:** nenhum dado de paciente.
- **O agente de IA** recebe 403.
