---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, contraste, preparo]
---
# ADR-282: Hidratação no contraste

## Contexto
A checagem renal (ADR-226) bloqueia o contraste abaixo da filtração mínima. Entre esse corte e a faixa de risco, a prevenção da nefropatia pelo contraste é a hidratação, que precisa estar prescrita antes do exame.

## Decisão
- **Configuração (admin):** filtração abaixo da qual a hidratação é exigida (30 a 60); uma ativa, só desativada.
- **Na marcação:** com a checagem renal abaixo do corte, aviso de hidratação.
- **Registro:** protocolo (soro fisiológico IV, bicarbonato IV, oral ou dispensada), volume (100 a 3000 mL, exceto dispensada), médico e, na dispensa, o motivo; só inserção.
- **Check-in:** sem o registro → 422 HIDRATACAO_PENDENTE.
- **Painel do dia:** exames que exigem hidratação e os pendentes.

## Consequências
- **Migration 215:** `contrast_hydration_settings` e `contrast_hydrations`.
- **API:** `GET/POST /api/v1/contrast-hydration-settings` (+`/:id/deactivate`), `POST /api/v1/appointments/:id/hydration`, `GET /api/v1/contrast-hydrations?data=`.
- **Aba "Hidratação no contraste"** (preparo). e2e 98zzzzzzzzzzj.
