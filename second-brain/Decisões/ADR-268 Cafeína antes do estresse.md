---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, agenda, medicina-nuclear, seguranca]
---
# ADR-268: Cafeína antes do estresse

## Contexto
O estresse farmacológico com dipiridamol ou adenosina (cintilografia de perfusão miocárdica) perde o efeito se o paciente tomou cafeína nas horas anteriores. O exame era feito assim mesmo, com resultado falso-negativo, ou perdido no dia.

## Decisão
- **Procedimento (admin):** horas sem cafeína (6 a 72); sem valor, a regra não vale.
- **Aviso na marcação:** café (mesmo descafeinado), chá preto ou mate, refrigerante de cola, chocolate e energético.
- **Conferência (equipe, antes do check-in):** horário da última cafeína ou "não consumiu"; não futura; só inserção, vale a mais recente. Liberada quando já passaram as horas.
- **Check-in:** sem conferência → 422 `CAFEINA_NAO_CONFERIDA`; cafeína recente → 422 `CAFEINA_RECENTE`.
- **Painel do dia:** os exames com a regra e a situação.

## Consequências
- **Migration 212:** `procedures.caffeine_free_hours` e `caffeine_checks`.
- **API:** `GET /api/v1/caffeine-procedures`, `PUT /api/v1/caffeine-procedures/:id`, `POST /api/v1/appointments/:id/caffeine-check`, `GET /api/v1/caffeine-checks?data=`.
- **Aba "Cafeína antes do estresse"** (Preparo e confirmação).
- e2e 98zzzzzzzzzx.
