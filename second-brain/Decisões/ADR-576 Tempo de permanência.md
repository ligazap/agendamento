---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-576: Tempo de permanência

## Contexto
Não havia medida do tempo total do paciente no hospital.

## Decisão
- `GET /reports/length-of-stay?de=&ate=` (admin, até 92 dias): espera até a primeira chamada, atendimento (início até checkout ou "realizado") e permanência total, média e mediana, por dia e por médico.

## Consequências
- Calculado das senhas, do checkout e da auditoria; sem tabela nova.
