---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, sadt, ressonancia, equipamento]
---
# ADR-293: Hélio da ressonância

## Contexto
O magneto supercondutor depende do hélio líquido. Nível baixo, pressão alta ou compressor parado antecedem um quench, com perda do equipamento e risco. A leitura periódica precisa de registro e alerta.

## Decisão
- **Limite (admin) por equipamento de ressonância:** nível mínimo (%) e pressão máxima (psi, opcional). Um ativo; trocar = desativar e criar.
- **Leitura (equipe):** nível, pressão e compressor (desligado exige observação). Só inserção.
- **Alertas:**
  - nível abaixo do mínimo;
  - pressão acima do máximo;
  - compressor desligado;
  - mais de 7 dias sem leitura.
- **Painel:** última leitura, consumo em pontos percentuais por 30 dias e histórico.

## Consequências
- **Migration 218:** `mri_helium_limits` (trava `regra_so_desativa`), `mri_helium_readings` (trava `so_insercao`).
- **API:**
  - `GET /api/v1/mri-helium?dias=`;
  - `POST /api/v1/mri-helium-limits` (+`/:id/deactivate`);
  - `POST /api/v1/equipments/:id/helium-readings`.
- **Aba "Hélio da ressonância"** (SADT). e2e 98zzzzzzzzzzw.
