---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, gestao-administrativa, frota]
---
# ADR-424: Saída e retorno de veículo

Parte da leva 9 de melhorias (ADR-420 a ADR-429): gestão administrativa. Nada pago nem externo (ADR-006).

## Contexto
Não se sabia quem estava com a ambulância, para onde foi e quanto rodou.

## Decisão
- **Saída:** motorista, destino, finalidade e km.
- **Retorno:** km, devolvendo os km rodados.
- **Regras:** uma saída aberta por veículo, também garantida no banco por índice único parcial. O km nunca volta. Mais de 3.000 km numa saída pede conferência.
- **Bloqueio:** veículo com licenciamento ou seguro vencido não sai (409 `VEICULO_IRREGULAR`).

## Consequências
- **Tabela** `vehicle_trips`.
- **Auditoria:** `saida_veiculo` e `retorno_veiculo`.
