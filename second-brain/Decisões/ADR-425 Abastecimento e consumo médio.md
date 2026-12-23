---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, gestao-administrativa, frota]
---
# ADR-425: Abastecimento e consumo médio

Parte da leva 9 de melhorias (ADR-420 a ADR-429): gestão administrativa. Nada pago nem externo (ADR-006).

## Contexto
Consumo fora do normal é o primeiro sinal de defeito ou de uso indevido.

## Decisão
- **Registro:** km, litros e valor (opcional); o km precisa ser maior que o do último abastecimento.
- **Consumo:** tanque cheio a tanque cheio (km desde o último ÷ litros). A lista mostra a média dos últimos abastecimentos.

## Consequências
- **Tabela** `vehicle_fuelings`.
- **Auditoria:** `abastecer_veiculo`.
