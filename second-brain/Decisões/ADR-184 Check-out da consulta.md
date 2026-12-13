---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, recepcao, continuidade]
---
# ADR-184: Check-out da consulta

## Contexto
O paciente saía da consulta com retorno pedido, exames solicitados ou encaminhamento interno e ia embora sem marcar. A recepção só descobria semanas depois, quando o paciente ligava (ou não voltava).

## Decisão
- **Fila do dia** (`GET /checkout?data=`): atendimentos em andamento ou realizados, com as pendências levantadas na hora: retorno programado sem agendamento do procedimento depois da consulta, item do pedido de exames com procedimento do hospital ainda não marcado, encaminhamento interno ainda não marcado. Mostra também os documentos emitidos (atestado, receita, relatório, pedido de exames, encaminhamento externo).
- **Check-out** (recepção e administrador): sem pendência sai "concluído"; com pendência exige a observação (o combinado com o paciente) e sai "pendente", com a lista congelada. Um por atendimento; o banco não deixa alterar.
- Só depois de o atendimento começar (`em_atendimento` ou `realizado`): antes → 422 `ATENDIMENTO_NAO_INICIADO`.
- **Indicador** (30 dias por padrão): atendimentos realizados, % com check-out e % que saíram com pendência.

## Consequências
- **Migration 170:** `appointment_checkouts` (imutável), com RLS, política e gatilho.
- **API:** `GET /api/v1/checkout`, `GET /checkout/indicators`, `GET` e `POST /appointments/:id/checkout`. Erros `PENDENCIA_SEM_OBSERVACAO` (com `detalhes.pendencias`) e `CHECKOUT_FEITO`.
- **Interface:** aba Check-out. **e2e 98zzzzy.**
