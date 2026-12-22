---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, enfermagem, neurologia]
---
# ADR-324: Escala de Glasgow

## Contexto
A queda do nível de consciência é sinal precoce de piora neurológica; a avaliação seriada com a escala de Glasgow e as pupilas precisa mostrar a tendência.

## Decisão
- **Avaliação:** ocular 1–4, verbal 1–5, motora 1–6 (o total vem do banco), pupilas e a reação à luz. Só inserção.
- **Alertas:**
  - total ≤ 8 (via aérea);
  - queda de 2 pontos ou mais desde a anterior;
  - anisocoria ou pupilas sem reação: acionar o médico.
- **Painel:** a última de cada paciente em 24 h, com a anterior, os alertas primeiro.

## Consequências
- **Migration 225:** `neuro_assessments` (total gerado).
- **API:** `GET/POST /api/v1/neuro-assessments`.
- **Aba "Escala de Glasgow"** (Assistencial). e2e 98zzzzzzzzzzzzb.
