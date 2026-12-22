---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, internacao, gestao-de-leitos, seguranca-do-paciente]
---
# ADR-343: Plano de alta hospitalar

## Contexto
Planejar a alta desde a internação reduz a permanência e as reinternações. O pós-alta (retorno) já existe; faltava a preparação durante a internação.

## Decisão
- **Plano (equipe), um aberto por paciente:** internação, alta prevista e as necessidades da lista (10 itens).
- **Cada necessidade** é concluída uma vez, só as do plano.
- **Alta uma vez:** com pendência exige o motivo (422 com a lista).
- **Painel:** abertos com o progresso e os dias além da previsão; em 30 dias, as altas na previsão e com o plano completo.

## Consequências
- **Migration 228:** `discharge_plans` (`so_completa`, um aberto por paciente), `discharge_plan_items` (`so_insercao`).
- **API:** `GET/POST /api/v1/discharge-plans`, `POST /:id/items`, `POST /:id/discharge`.
- **Aba "Plano de alta"** (Assistencial). e2e 98zzzzzzzzzzzzu.
