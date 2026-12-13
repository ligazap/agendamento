---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, recepcao, ligazap]
---
# ADR-187: Avisos da agenda

## Contexto
Recados como "Dra. Ana atende só retornos nesta semana" ou "elevador do bloco B parado" ficavam no grupo da recepção; quem agendava (a equipe, o bot) não via.

## Decisão
- **Aviso num período** (até um ano, de hoje em diante), de um profissional, de uma sala ou geral, criado pela recepção ou pelo administrador. Só é desativado; o banco não deixa alterar.
- **Interno** (só a equipe) ou **público** (também o bot e o portal: o texto é para o paciente).
- **Onde aparece:** na busca de horários (`avisos_agenda` em cada resultado, para os profissionais e salas dos horários e o período buscado) e nos avisos do agendamento (`financeiro.avisos`, "Aviso da agenda: ...").

## Consequências
- **Migration 173:** `schedule_notices`, com RLS, política e gatilho.
- **API:** `GET` e `POST /api/v1/schedule-notices`, `POST /schedule-notices/:id/deactivate`; `avisos_agenda` em `GET /availability`.
- **Interface:** aba Avisos da agenda e os avisos na busca. **e2e 98zzzzzb.**
