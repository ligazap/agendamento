---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, sadt, radioprotecao, epi]
---
# ADR-294: Aventais de chumbo

## Contexto
A proteção radiológica pede o inventário dos EPIs plumbíferos e a inspeção anual da integridade. Um avental com fissura deixa de proteger.

## Decisão
- **Inventário (admin):** código (único entre os ativos), tipo, equivalência em chumbo (mm) e local. Só desativado.
- **Inspeção (equipe):**
  - método (visual e tátil, fluoroscopia, radiografia), resultado e data (não futura);
  - reprovado exige observação e retira o EPI de uso.
- **Situação:**
  - vencido: sem inspeção ou a última há mais de um ano;
  - a vencer: em 30 dias;
  - em dia.
- **Painel:** EPIs em uso e os retirados com o motivo.

## Consequências
- **Migration 218:** `radiation_ppe` (trava `regra_so_desativa`), `radiation_ppe_inspections` (trava `so_insercao`).
- **API:** `GET/POST /api/v1/radiation-ppe` (+`/:id/deactivate`, `/:id/inspections`).
- **Aba "Aventais de chumbo"** (SADT). e2e 98zzzzzzzzzzx.
