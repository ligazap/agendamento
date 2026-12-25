---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-559: Alerta de espera longa

## Contexto
A fila mostra a espera, mas ninguém percebe quando passa do razoável.

## Decisão
- `queue_wait_limits`: padrão do hospital (sem configuração, 30 min) e, se quiser, por sala (5 a 240 min); `GET/PUT /queue/wait-limits` (admin altera).
- A fila marca `espera_longa` na senha aguardando que passou do limite, com destaque, e o resumo conta. O Início ganha o indicador **Espera na recepção** (alerta).
- A sala que sai da lista volta ao padrão (minutos nulo; o app não apaga linhas).

## Consequências
- A recepção vê na hora quem esperou demais.
