---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, janela, antecedencia]
---
# ADR-163: Janela de agendamento

## Contexto
Só havia a antecedência mínima do bot, igual para tudo. Cirurgias e exames com preparo precisam de prazo maior. Já a agenda aberta muito à frente acumulava marcações que viravam falta.

## Decisão
- **Regra:** por procedimento ou por tipo de atendimento.
  - Antecedência mínima de 0 a 720 horas e máxima de 1 a 365 dias.
  - Vale para todos os canais ou só para os automáticos (bot e portal).
  - Uma regra ativa por tipo, procedimento e canais. Criada e desativada pelo administrador; a desativação é final.
- **Qual vale:**
  - Em cada grupo de canais, a regra do procedimento vale antes da do tipo.
  - No canal automático valem as duas (a de todos e a dos automáticos), e fica a mais restritiva.
- **Busca de horários:** só oferece o que está na janela e informa a janela.
- **Marcação fora da janela:** 422 `FORA_DA_JANELA`.
- **Exceções:** o encaixe e as séries (ciclos, radioterapia, recorrente, jornada) não seguem a janela.

## Consequências
- **Migration 149:** `booking_windows`, com RLS, política e gatilho.
- **API:**
  - `GET /api/v1/booking-windows`;
  - `POST /booking-windows` e `/:id/deactivate` (administrador);
  - o campo `resultados[].janela` na busca.
- **Aba "Janela de agendamento"** (prefixo `jw`) e aviso na busca de horários.
- **e2e 98zzzzd.**
