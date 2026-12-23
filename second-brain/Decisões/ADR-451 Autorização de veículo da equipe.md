---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, facilidades, estacionamento]
---
# ADR-451: Autorização de veículo da equipe

Parte da leva 12 de melhorias (ADR-450 a ADR-459): facilidades da equipe. Nada pago nem externo (ADR-006).

## Contexto
Sem lista de veículos autorizados, a portaria não sabe quem pode entrar.

## Decisão
- **Autorizar (admin e recepção):** placa (padrão antigo ou Mercosul, normalizada), pessoa, setor, veículo, vaga fixa opcional e validade de até 1 ano.
- **Garantias no banco:** uma autorização ativa por placa e uma pessoa por vaga fixa (índices únicos parciais).
- **Vagas reservadas:** PCD, idoso, gestante, ambulância e carga nunca viram vaga fixa (409 `VAGA_RESERVADA`).
- **Revogar:** com motivo; libera a placa e a vaga.

## Consequências
- **Tabela** `parking_permits`.
- **Auditoria:** `autorizar_veiculo` e `revogar_veiculo`.
