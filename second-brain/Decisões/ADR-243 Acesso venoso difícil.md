---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, enfermagem]
---
# ADR-243: Acesso venoso difícil

## Contexto
Paciente oncológico depois de muitos ciclos tem veias difíceis: punções repetidas atrasam o exame com contraste ou o PET-CT. O que deu certo da última vez não ficava registrado.

## Decisão
- **Paciente marcado (equipe):** motivo; um ativo por paciente; só desativado.
- **Exames com punção (admin):** `procedures.requires_iv`. **Chegada antecipada (admin):** 5 a 60 min; uma configuração ativa.
- **Marcação de exame com punção para o paciente marcado:** aviso para chegar antes e avisar a enfermagem, com o último acesso que deu certo e o cateter de longa permanência ativo (ADR-113).
- **Registro do acesso (equipe), uma vez por exame, só inserção:** dispositivo, local, calibre, tentativas, guiado por ultrassom, sucesso.
- **Histórico por paciente e painel do dia.** O check-in não é bloqueado.

## Consequências
- **Migration 205:** `difficult_iv_access`, `procedures.requires_iv`, `iv_access_settings`, `iv_access_records`.
- **API:** `GET/POST /api/v1/difficult-iv-access`, `POST /:id/deactivate`, `GET /api/v1/difficult-iv-access/day?data=`, `POST /api/v1/iv-access-settings` (+`/:id/deactivate`), `GET/PUT /api/v1/iv-procedures`, `POST /api/v1/appointments/:id/iv-access`, `GET /api/v1/patients/:id/iv-access`.
- **Aba "Acesso venoso difícil"** (Preparo e segurança).
- e2e 98zzzzzzzzy.
