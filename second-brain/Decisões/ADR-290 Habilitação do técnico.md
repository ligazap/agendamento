---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, equipe, seguranca]
---
# ADR-290: Habilitação do técnico

## Contexto
Tomografia, ressonância e mamografia exigem técnico com habilitação vigente na modalidade, e a vigilância sanitária pede o registro de quem realizou cada exame.

## Decisão
- **Técnico (admin):** nome e registro profissional (único entre os ativos, sem diferença de caixa); só desativado. Desativar o técnico desativa as habilitações.
- **Habilitação (admin):** uma ativa por modalidade, com validade futura. A renovação troca a ativa na mesma operação.
- **Configuração (admin):** as modalidades em que o "realizado" exige o técnico (422 TECNICO_PENDENTE).
- **Técnico do exame:** registrado com o exame em atendimento, um por exame; só inserção. Precisa de habilitação vigente na data do exame (422 TECNICO_NAO_HABILITADO).
- **Painel:** técnicos, habilitações vencidas e a vencer em 60 dias, exames por técnico.

## Consequências
- **Migration 217:** `technologist_settings`, `technologists` e `technologist_qualifications` (trava `regra_so_desativa`); `exam_technologists` (trava `so_insercao`).
- **API:**
  - `GET/POST /api/v1/technologists` (+`/:id/deactivate`, `/:id/qualifications`);
  - `POST /api/v1/technologist-settings` (+`/:id/deactivate`);
  - `POST /api/v1/appointments/:id/technologist`.
- **Aba "Habilitação do técnico"** (SADT). e2e 98zzzzzzzzzzs.
