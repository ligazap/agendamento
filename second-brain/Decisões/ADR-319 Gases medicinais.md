---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, apoio, infraestrutura]
---
# ADR-319: Gases medicinais

## Contexto
A falta de oxigênio é um evento grave; a central de gases precisa de inspeção diária do tanque, da reserva, da pressão e dos alarmes.

## Decisão
- **Inspeção (equipe):** nível do tanque de O₂ líquido, cilindros reserva, pressão das redes e alarmes.
  - abaixo de 30% exige o pedido de abastecimento (422; o banco confere);
  - pressão ou alarme com problema exige a observação.
- **Painel:** a inspeção de hoje (pendente sem ela), o nível atual, alertas (inclusive menos de 2 cilindros reserva) e 30 dias de histórico.

## Consequências
- **Migration 224:** `medical_gas_inspections` (`so_insercao`).
- **API:** `GET/POST /api/v1/medical-gases`.
- **Aba "Gases medicinais"** (Apoio). e2e 98zzzzzzzzzzzw.
