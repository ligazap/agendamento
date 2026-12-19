---
tipo: decisao
status: aceita
data: 2026-12-19
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, recepcao]
---
# ADR-235: Lotação da sala de espera

## Contexto
Com várias salas de exame atendendo ao mesmo tempo, a sala de espera da imagem lota em algumas faixas (paciente e acompanhante). A agenda olhava só a sala de atendimento.

## Decisão
- **Sala de espera:** nome, lugares, lugares por paciente (1 a 3; padrão 2: paciente e acompanhante) e faixa (15, 30 ou 60 minutos). O admin liga a ela as salas de atendimento (`rooms.waiting_area_id`; uma sala em uma espera só).
- **Ocupação:** cada agendamento ativo nas salas ligadas ocupa os lugares por paciente na faixa do início.
- **Busca:** não oferece horário que passaria da lotação (filtro único da busca). **Marcação:** 409 `SALA_ESPERA_LOTADA`, em todos os canais, também no encaixe.
- **Painel do dia:** ocupação de cada faixa (livre, cheia a partir de 75%, lotada).
- Desativar a sala de espera desliga as salas.

## Consequências
- **Migration 203:** `waiting_areas` e `rooms.waiting_area_id`.
- **API:** `GET /api/v1/waiting-areas`, `GET /api/v1/waiting-areas/occupancy?data=`, `POST /api/v1/waiting-areas`, `PUT /:id`, `POST /:id/rooms`, `POST /:id/deactivate` (admin).
- **Aba "Lotação da sala de espera"** (Regras da agenda).
- Conta pelo início do agendamento; a chegada antecipada e o atraso não entram.
- e2e 98zzzzzzzzq.
