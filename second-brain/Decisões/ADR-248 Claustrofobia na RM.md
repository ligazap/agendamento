---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, ressonancia]
---
# ADR-248: Claustrofobia na RM

## Contexto
O questionário da ressonância (ADR-229) pergunta a claustrofobia, mas a resposta só virava um aviso. O paciente chegava sem conduta combinada e o exame era interrompido ou perdido.

## Decisão
- **Configuração (admin):** antecedência do ansiolítico (15 a 120 min); uma ativa; só desativada. Sem ela, a regra não vale.
- **Check-in da RM com claustrofobia no questionário:** 422 `CLAUSTROFOBIA_PENDENTE` até a equipe registrar a conduta: ansiolítico ou sedação (com o médico), RM aberta, acompanhante ou nenhuma. Uma por exame, só inserção. No ansiolítico, a resposta traz a orientação (tomar N min antes, vir acompanhado, não dirigir).
- **Marcação de RM para quem relatou claustrofobia antes:** aviso com a última conduta.
- **Painel do dia.**

## Consequências
- **Migration 207:** `claustrophobia_settings`, `claustrophobia_plans`.
- **API:** `GET/POST /api/v1/claustrophobia-settings` (+`/:id/deactivate`), `POST /api/v1/appointments/:id/claustrophobia`, `GET /api/v1/claustrophobia?data=`.
- **Aba "Claustrofobia na RM"** (Preparo e segurança).
- e2e 98zzzzzzzzzd.
