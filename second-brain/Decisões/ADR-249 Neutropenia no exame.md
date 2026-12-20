---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, laboratorio]
---
# ADR-249: Neutropenia no exame

## Contexto
Paciente em quimioterapia com neutrófilos baixos fica exposto na recepção e na sala de espera. A equipe só sabia se alguém olhasse o hemograma.

## Decisão
- **Configuração (admin):** mínimo de neutrófilos (500 a 2.000/mm³) e validade do hemograma (1 a 14 dias); uma ativa; só desativada.
- **Vale para os exames.** Neutrófilos = a última contagem liberada no laboratório na validade.
- **Marcação:** aviso da precaução protetora (primeiro horário, sem espera, máscara).
- **Check-in:** abaixo do mínimo → 422 `NEUTROPENIA_PENDENTE` com o valor, até a equipe registrar as medidas (primeiro horário, sala isolada, máscara, sem espera). Uma por exame, só inserção.
- **Painel do dia.**

## Consequências
- **Migration 207:** `neutropenia_settings`, `neutropenia_acks`.
- **API:** `GET/POST /api/v1/neutropenia-settings` (+`/:id/deactivate`), `POST /api/v1/appointments/:id/neutropenia`, `GET /api/v1/neutropenia?data=`.
- **Aba "Neutropenia no exame"** (Preparo e segurança).
- e2e 98zzzzzzzzze.
