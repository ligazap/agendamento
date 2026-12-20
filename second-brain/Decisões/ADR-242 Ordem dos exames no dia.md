---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, exames]
---
# ADR-242: Ordem dos exames no dia

## Contexto
Alguns exames no mesmo dia precisam de ordem: o contraste atrapalha o ultrassom, o iodo atrapalha a cintilografia. O intervalo mínimo (ADR-169) olha horas, não a ordem.

## Decisão
- **Regra (admin):** "primeiro → depois", motivo e modo (avisar ou bloquear). Um par ativo só, em qualquer sentido; só desativada.
- **Marcação:** olha os exames ativos do paciente no mesmo dia (fuso do hospital). Na ordem errada, bloquear → 422 `ORDEM_EXAMES` em todos os canais; avisar → a marcação segue com o aviso.
- **Busca com o paciente:** não oferece os horários que o bloqueio recusaria (filtro único da busca).
- **Painel do dia:** os pares fora de ordem.

## Consequências
- **Migration 205:** `exam_order_rules`.
- **API:** `GET/POST /api/v1/exam-order-rules`, `POST /:id/deactivate`, `GET /api/v1/exam-order?data=`.
- **Aba "Ordem dos exames no dia"** (Regras da agenda).
- e2e 98zzzzzzzzx.
