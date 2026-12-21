---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, agenda, ressonancia, seguranca]
---
# ADR-267: Tatuagem recente na RM

## Contexto
O pigmento de tatuagem ou maquiagem definitiva recente pode aquecer e queimar na ressonância; o serviço pede um intervalo mínimo e avisa o técnico nas antigas. A triagem da RM não guardava a data da tatuagem.

## Decisão
- **Configuração (admin):** dias mínimos entre a tatuagem e a ressonância (7 a 90); uma ativa, só desativada. Sem ela, a regra não vale.
- **Registro (equipe):** tipo (tatuagem, maquiagem definitiva), região e data (não futura); várias por paciente; só desativado.
- **Ressonância antes dos dias mínimos** da tatuagem mais recente → 409 `TATUAGEM_RECENTE` com a data liberada; a busca não oferece esses dias (filtro único da busca).
- **Tatuagem antiga:** aviso na marcação (avisar o técnico; compressa fria se aquecer). Painel do dia com as RMs desses pacientes.

## Consequências
- **Migration 211:** `tattoo_settings` e `patient_tattoos`.
- **API:** `GET/POST /api/v1/tattoo-settings` (+`/:id/deactivate`), `GET/POST /api/v1/tattoo-patients` (+`/:id/deactivate`), `GET /api/v1/tattoos?data=`.
- **Aba "Tatuagem recente na RM"** (Preparo e confirmação).
- e2e 98zzzzzzzzzw.
