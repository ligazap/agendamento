---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, semana]
---
# ADR-363: Carga da agenda na semana

Parte da leva 3 de melhorias de interface (ADR-360 a ADR-369). Nada pago nem externo (ADR-006).

## Contexto
O Meu dia mostrava só o dia de hoje. A recepção não via quando a semana ia apertar.

## Decisão
- **Servidor:** `GET /meu-dia` passa a trazer `semana`, com 7 dias a partir de hoje no fuso do hospital e os atendimentos ativos ou realizados de cada dia.
- **Quem recebe:** só os perfis que veem a agenda; os outros recebem `null`.
- **Tela:** o Meu dia desenha barras com o dia de pico em destaque e o total da semana.
- **Modo painel:** repete os números.

## Consequências
- **Consulta:** uma só, com `generate_series`; sem tabela nova nem dado de paciente.
