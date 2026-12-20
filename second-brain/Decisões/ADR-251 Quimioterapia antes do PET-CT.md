---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, medicina-nuclear, quimioterapia]
---
# ADR-251: Quimioterapia antes do PET-CT

## Contexto
PET-CT de resposta feito logo depois de um ciclo de quimioterapia sai alterado (captação reduzida no tumor e medula ativada). O intervalo dependia de alguém lembrar a data da última sessão.

## Decisão
- **Configuração (admin):** dias mínimos depois da última sessão (7 a 60); uma ativa; só desativada. Sem ela, a regra não vale.
- **Sessão** = agendamento do tipo medicação ativo ou realizado.
- **PET-CT a menos de N dias da última sessão:** 422 `QUIMIO_RECENTE_PET` com a data liberada, em todos os canais; a busca não oferece esses horários (filtro único da busca).
- **Sessão marcada a menos de N dias antes de um PET-CT já marcado:** aviso para remarcar o PET-CT ou confirmar com o oncologista.
- **Painel:** os PET-CT dos próximos dias com a última sessão e o intervalo.

## Consequências
- **Migration 207:** `chemo_pet_settings`.
- **API:** `GET/POST /api/v1/chemo-pet-settings` (+`/:id/deactivate`), `GET /api/v1/chemo-pet?dias=`.
- **Aba "Quimioterapia antes do PET-CT"** (Regras da agenda).
- e2e 98zzzzzzzzzg.
