---
tipo: decisao
status: aceita
data: 2026-12-15
projeto: "[[LigaSystem]]"
tags: [adr, agenda, internacao, alta, retorno]
---
# ADR-209: Retorno pós-alta

## Contexto
Na alta do leito, ninguém garantia a consulta de retorno. O paciente saía sem horário e só voltava quando piorava.

## Decisão
- **Regra por especialidade** (só admin): procedimento do retorno e prazo de 1 a 90 dias. Uma regra ativa por especialidade; a regra só pode ser desativada.
- **Na alta** (reserva de leito ocupado → liberado), na mesma transação, abre o retorno com prazo de hoje + dias.
  - Se o paciente já tem consulta futura do procedimento, o retorno nasce "agendado". A consulta da própria internação não conta.
  - Se não tem, nasce "pendente" e avisa pelo WhatsApp (`discharge.followup_needed`).
- **Marcação:** pela aba, com horário do mesmo procedimento (`PROCEDIMENTO_DIFERENTE`). Uma consulta marcada por outro caminho depois da alta fecha a pendência sozinha.
- **Dispensa** com motivo (ex.: seguimento em outro serviço).

## Consequências
- **Migration 192:** `discharge_followup_rules` e `discharge_followups`, com RLS e gatilhos de guarda.
- **API:** `GET/POST /api/v1/discharge-followup-rules`, `POST /discharge-followup-rules/{id}/deactivate`, `GET /discharge-followups`, `POST /discharge-followups/{id}/schedule` e `/dismiss`. O `PATCH /bed-reservations/{id}` da alta devolve `retorno_pos_alta`.
- **Aba "Retorno pós-alta"**, com vencidos e o índice "no prazo" em 30 dias. Auditoria em `discharge_followup_rule` e `discharge_followup`.
