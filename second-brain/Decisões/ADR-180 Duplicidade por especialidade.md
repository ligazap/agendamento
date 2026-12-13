---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, duplicidade, whatsapp]
---
# ADR-180: Duplicidade por especialidade

## Contexto
Pelo WhatsApp e pelo portal, o mesmo paciente marcava duas ou três consultas na mesma especialidade (esquecia a anterior ou "garantia" uma data mais cedo). As vagas ficavam presas e o paciente faltava numa delas.

## Decisão
- **Regra** (administrador): por especialidade, ou geral (sem especialidade), com janela opcional em dias. Sem janela, conta qualquer consulta futura (agendada ou confirmada) na mesma especialidade; com janela, só a que estiver a até N dias da nova. A regra da especialidade prevalece sobre a geral. Uma ativa por especialidade; só é desativada.
- **Vale para consultas.** O encaixe, as séries (jornada e agendamento recorrente) e a remarcação (o próprio agendamento) não contam.
- **Bot e portal:** 409 `AGENDAMENTO_DUPLICADO`, com o protocolo e a data da consulta existente em `detalhes.existente`, para o LigaZap oferecer a remarcação.
- **Equipe:** só marca com `duplicidade_dispensa` (justificativa), que fica nos avisos do financeiro. Na tela, o 409 abre o pedido de justificativa.

## Consequências
- **Migration 166:** `duplicate_booking_rules`, com RLS, política e gatilho.
- **API:** `GET /api/v1/duplicate-rules`; `POST /duplicate-rules` e `/:id/deactivate` (administrador).
- **Aba "Duplicidade"** (prefixo `ky`).
- **e2e 98zzzzu.**
