---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, agenda, contraste, seguranca]
---
# ADR-269: Radiologista no contraste

## Contexto
O exame com contraste exige um médico radiologista na unidade para atender uma reação. A agenda marcava a tomografia e a ressonância com contraste em qualquer horário, inclusive sem radiologista de plantão.

## Decisão
- **Configuração (admin):** as modalidades (tomografia, ressonância) em que o exame com contraste (preparo com contraste) exige o radiologista; uma ativa, só desativada. Sem ela, a regra não vale.
- **Plantões (admin):** radiologista, início e fim (até 14 h); sem sobreposição; só cancelados, e só sem exames com contraste.
- **Na marcação:** o exame precisa caber inteiro num plantão ativo → 422 `SEM_RADIOLOGISTA`; a busca não oferece outros horários (filtro único da busca).
- **Painel do dia:** os plantões com os exames e os exames com contraste sem cobertura.

## Consequências
- **Migration 212:** `contrast_supervision_settings` e `radiologist_shifts`.
- **API:** `GET/POST /api/v1/contrast-supervision-settings` (+`/:id/deactivate`), `POST /api/v1/radiologist-shifts` (+`/:id/cancel`), `GET /api/v1/radiologist-shifts?data=`.
- **Aba "Radiologista no contraste"** (Preparo e confirmação).
- e2e 98zzzzzzzzzy.
