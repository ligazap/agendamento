---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, contraste, seguranca]
---
# ADR-256: Dose do contraste

## Contexto
O volume de contraste dependia da memória do técnico: não havia dose de referência pelo peso, nem registro do que foi aplicado em cada exame.

## Decisão
- **Configuração (admin):** mL/kg e teto em mL do contraste iodado e do gadolínio; uma ativa; só desativada.
- **Dose recomendada:** o menor entre peso × mL/kg e o teto (gadolínio na ressonância, iodado nos demais exames com contraste).
- **Registro (equipe), no exame em atendimento ou realizado:** peso e volume; acima da recomendação, só com justificativa (422 `DOSE_ACIMA_SEM_JUSTIFICATIVA`). Um por exame; imutável.
- **Consulta do exame:** a recomendação pelo último peso conhecido.
- **Painel do dia:** exames com contraste, a dose e os acima da recomendação.

## Consequências
- **Migration 209:** `contrast_dose_settings`, `contrast_doses`.
- **API:** `GET/POST /api/v1/contrast-dose-settings` (+`/:id/deactivate`), `GET/POST /api/v1/appointments/:id/contrast-dose`, `GET /api/v1/contrast-doses?data=`.
- **Aba "Dose do contraste"** (Preparo e confirmação).
- e2e 98zzzzzzzzzl.
