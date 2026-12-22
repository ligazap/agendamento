---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, medicina-nuclear, pediatria]
---
# ADR-310: Dose pediátrica

## Contexto
Na criança, a atividade do radiofármaco é ajustada pelo peso. O cartão de dosagem pediátrica da EANM dá a atividade de base, a classe e o múltiplo por faixa de peso.

## Decisão
- **Cálculo:** atividade = base × múltiplo da classe (A, B ou C) na faixa de peso.
  - Faixa de 3 a 68 kg; abaixo de 3 usa 3.
  - Nunca abaixo da atividade mínima do radiofármaco.
  - Acima de 68 kg → 422 USE_DOSE_ADULTO.
- **Tabela:** FDG, MDP, DMSA, MAG3, MAA, pertecnetato, MIBG-I123 e DOTA-Ga68, pelo cartão de 2016. **Deve ser revista pelo médico nuclear do serviço antes do uso.**
- **Prescrição (farmácia, admin):** só para paciente menor de 18 anos (422 NAO_PEDIATRICO). Mais de 10% de diferença da calculada exige justificativa (o banco confere). Só inserção.

## Consequências
- **Migration 222:** `pediatric_dose_prescriptions` (trava `so_insercao`).
- **API:**
  - `GET /api/v1/pediatric-doses`;
  - `GET /api/v1/pediatric-doses/calc?agente=&peso_kg=`;
  - `POST /api/v1/pediatric-doses`.
- **Aba "Dose pediátrica"** (SADT). e2e 98zzzzzzzzzzzn.
