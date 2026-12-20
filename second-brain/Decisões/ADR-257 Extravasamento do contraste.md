---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, contraste, enfermagem]
---
# ADR-257: Extravasamento do contraste

## Contexto
O extravasamento do contraste era anotado em papel, sem retorno combinado nem lembrança no exame seguinte.

## Decisão
- **Registro (equipe), no exame com contraste em atendimento ou realizado:** volume, local, gravidade e medidas (compressa fria, elevação, avaliação médica, cirurgia plástica). O grave exige a avaliação médica. Um por exame; imutável. Também pelo protocolo do exame.
- **Retorno da enfermagem em 24 h:** evolução (melhora, estável, piora) e canal; na piora, a resposta pede a avaliação médica no mesmo dia.
- **Lista:** pendentes de retorno e atrasados.
- **Próximo exame com contraste:** aviso do extravasamento anterior na marcação.

## Consequências
- **Migration 209:** `contrast_extravasations`, `extravasation_followups`.
- **API:** `POST /api/v1/appointments/:id/extravasation`, `POST /api/v1/extravasations` (pelo protocolo), `POST /api/v1/extravasations/:id/follow-up`, `GET /api/v1/extravasations?situacao=`.
- **Aba "Extravasamento"** (Preparo e confirmação).
- e2e 98zzzzzzzzzm.
