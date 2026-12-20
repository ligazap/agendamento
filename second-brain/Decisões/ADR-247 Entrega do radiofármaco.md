---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, medicina-nuclear, estoque]
---
# ADR-247: Entrega do radiofármaco

## Contexto
O FDG chega da radiofarmácia em horários e quantidades combinados e perde atividade em poucas horas. PET-CT marcado fora da janela da entrega, ou além das doses, fica sem radiofármaco.

## Decisão
- **Configuração (admin):** horas de uso da dose depois da chegada (1 a 12); uma ativa; só desativada. Sem ela, a regra não vale.
- **Entregas (admin):** data, hora, doses (1 a 100) e fornecedor; só canceladas, e só sem PET-CT marcado na janela (409 `ENTREGA_COM_AGENDAMENTOS`).
- **PET-CT:** o início precisa cair na janela de uma entrega ativa com dose livre; senão 422 `RADIOFARMACO_SEM_ENTREGA` ou 409 `RADIOFARMACO_ESGOTADO`, em todos os canais. A busca não oferece esses horários (filtro único da busca).
- **Painel do dia:** as entregas, as doses usadas e livres e os exames de cada uma. Complementa a cota diária do estoque (ADR do estoque do FDG).

## Consequências
- **Migration 206:** `radiopharm_settings`, `radiopharm_deliveries`.
- **API:** `GET/POST /api/v1/radiopharm-settings` (+`/:id/deactivate`), `GET/POST /api/v1/radiopharm-deliveries` (`GET ?data=`), `POST /api/v1/radiopharm-deliveries/:id/cancel`.
- **Aba "Entrega do radiofármaco"** (Regras da agenda).
- e2e 98zzzzzzzzzc.
