---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, calendario, ical, profissional]
---
# ADR-156: Calendário do profissional (iCal)

## Contexto
Os médicos pediam a agenda no celular. Sem um perfil de médico no sistema, a recepção mandava prints da agenda.

## Decisão
- **Link privado iCal** (RFC 5545) por profissional, criado pelo administrador (até 3 ativos por profissional).
  - O token aparece uma única vez; o banco guarda só o hash SHA-256.
  - O acesso público (`GET /cal/<token>.ics`) passa por `calendar_feed_lookup`, uma função SECURITY DEFINER que devolve só os ids. O resto roda no contexto do hospital, com RLS.
- **Conteúdo:** de 14 dias atrás a 90 dias à frente.
  - Agendamentos: tipo, procedimento, sala, protocolo e situação, **sem nome de paciente**.
  - Sessões em grupo.
  - Bloqueios, como "Agenda bloqueada".
  - Linhas dobradas em 75 octetos; `no-store`; atualização sugerida de hora em hora.
- **Controle:** registro do último acesso e do total de acessos. A revogação é final (gatilho).

## Consequências
- **Migration 143:** `calendar_feeds` e `calendar_feed_lookup`, sem acesso de anon/authenticated, com RLS, política e gatilho.
- **API:**
  - `GET/POST /api/v1/calendar-feeds` e `/:id/revoke` (administrador);
  - rota pública `/cal`.
- **Aba "Calendário do profissional"** (prefixo `cl`).
- **e2e 98zzzw.**
