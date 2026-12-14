---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, lista-de-espera, prazo]
---
# ADR-207: Prazo clínico na lista de espera

## Contexto
A prioridade da lista de espera (urgente, alta, normal) não diz até quando o paciente pode esperar. Um paciente "normal" que precisa começar a quimioterapia em 5 dias ficava atrás de outros sem prazo.

## Decisão
- **Prazo clínico** por entrada: data, motivo (obrigatório) e dias de alerta (1 a 60, padrão 7). Só para entradas abertas e datas futuras; pode ser removido.
- **Ordem:** quem está na janela de alerta passa à frente na oferta em cascata (`waitlist_offer_next`), no aviso da fila (`notifyWaitlist`) e na listagem; depois prioridade, prazo e chegada.
- **Alerta:** o pg_cron (`enqueue_waitlist_deadline_alerts`, diário às 10:07 UTC) manda `waitlist.deadline_near` uma vez por prazo, à equipe (sem telefone do paciente). Mudar o prazo reabre o alerta.

## Consequências
- **Migration 191:** colunas novas em `waitlist`, índice, nova `waitlist_offer_next` (com `prazo_clinico` no payload de `waitlist.slot_offered`), função de alerta, cron `ligasystem-prazo-clinico` e leitura de `specialties` para o worker.
- **API:** `GET /api/v1/waitlist/deadlines` e `POST /waitlist/{id}/deadline`; `GET /waitlist` traz `prazo_clinico` e `motivo_prazo`.
- **Aba "Prazo clínico"** e auditoria `waitlist:prazo_clinico` / `waitlist:prazo_removido`.
