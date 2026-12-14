---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, sem-hora-marcada, whatsapp, recepcao]
---
# ADR-174: Atendimento sem hora marcada

## Contexto
Coleta de laboratório, vacina e curativo atendem por ordem de chegada. Marcar horário nesses serviços criava agenda falsa; sem marcar, a recepção não sabia quantos viriam e a fila estourava.

## Decisão
- **Serviço** (administrador): procedimento, nome, dias da semana, horário de atendimento, vagas por dia, se o bot e o portal reservam, orientações (ex.: jejum). Um serviço ativo por procedimento.
- **Reserva do dia**, não do horário (bot, portal e recepção):
  - dentro do limite diário (trava no serviço) → senão 409 `SEM_VAGAS_NO_DIA`;
  - até 60 dias à frente, só nos dias de atendimento e, no dia, antes do fim;
  - uma por paciente, serviço e dia;
  - paciente com óbito registrado → 422.
- **Evento `walk_in.booked`** com a mensagem de confirmação: dia, horário, ordem de chegada e orientações.
- **Na chegada**, a recepção dá a senha (sequencial do dia, só no dia da reserva); depois marca o atendimento.
- **Cancelamento:** o bot só cancela a reserva do paciente da conversa (telefone, CPF ou responsável).
- **Fechar o dia** (depois do fim): reservas sem chegada viram falta.
- A reserva não é agendamento: não ocupa a grade nem gera financeiro.

## Consequências
- **Migration 160:** `walkin_services` e `walkin_bookings`, com RLS, política e gatilhos (reserva atendida, cancelada ou com falta não muda).
- **API:**
  - `GET /api/v1/walk-in/services`;
  - `POST /walk-in/services` e `/:id/deactivate` (administrador);
  - `GET /walk-in/availability`;
  - `POST /walk-in/bookings` (bot e equipe, com idempotência);
  - `GET /walk-in/bookings?dia=` (painel);
  - `POST /walk-in/bookings/:id/cancel`, `/arrive`, `/finish`;
  - `POST /walk-in/close-day`.
- **Aba "Sem hora marcada"** (prefixo `kw`).
- **e2e 98zzzzn.**
