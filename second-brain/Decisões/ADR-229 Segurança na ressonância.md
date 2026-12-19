---
tipo: decisao
status: aceita
data: 2026-12-19
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, ressonancia]
---
# ADR-229: Segurança na ressonância

## Contexto
Marcapasso, implante coclear, clipe de aneurisma e metal no corpo podem contraindicar a ressonância. O questionário era feito em papel na chegada; o risco aparecia tarde demais.

## Decisão
- **Na marcação** de exame de modalidade `ressonancia`: abre o questionário (`mri_safety_screenings`, pendente) e devolve um aviso. Na remarcação, as respostas seguem para o novo horário.
- **Respostas:** bot (com o telefone do titular), portal ou recepção. Itens de risco: marcapasso ou CDI, neuroestimulador, implante coclear, clipe de aneurisma, metal no corpo ou nos olhos, bomba implantada, prótese ou stent há menos de 6 semanas. Claustrofobia não é risco: vira informação para a equipe.
- **Sem risco:** liberado. **Com risco:** o radiologista (admin) decide aprovado ou contraindicado, com nome e motivo; a decisão é definitiva (gatilho).
- **Check-in:** só liberado ou aprovado (`RM_TRIAGEM_PENDENTE`, `RM_AGUARDA_RADIOLOGISTA`, `RM_CONTRAINDICADA`).
- **Painel:** abertas (pendente e risco) por padrão.

## Consequências
- **Migration 202:** `mri_safety_screenings`.
- **API:** `GET /api/v1/mri-screenings`, `POST /api/v1/appointments/:id/mri-screening` (bot e equipe), `POST /api/v1/mri-screenings/:id/review` (admin).
- **Aba "Segurança na ressonância"**.
- **Pendente no LigaZap:** o bot fazer as perguntas e enviar as respostas.
- e2e 98zzzzzzzzk.
