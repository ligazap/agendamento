---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, obito, whatsapp, recepcao]
---
# ADR-172: Registro de óbito

## Contexto
Depois do óbito, o paciente continuava na agenda, na fila de espera e nos retornos. A família recebia lembretes, cobranças e convites de rastreamento pelo WhatsApp. Não havia um lugar para registrar o óbito e parar tudo de uma vez.

## Decisão
- **Registro** (recepção e administrador): prontuário, data do óbito (não futura, não antes do nascimento), quem informou (família, óbito no hospital, declaração de óbito, outro) e observações. Um registro ativo por paciente.
- **Na mesma transação:**
  - agenda futura (agendado e confirmado) cancelada com o motivo padronizado "Óbito", **sem** `appointment.cancelled` (nenhuma mensagem ao paciente);
  - fila de espera, retornos sem consulta realizada, consultas de resultado abertas e reservas sem hora marcada cancelados;
  - link do portal revogado e sessões encerradas;
  - o resumo do que foi cancelado fica no registro.
- **Evento `patient.deceased`** (prontuário, telefone e data): o LigaZap para lembretes, campanhas e cobranças daquele telefone. Sem `mensagem_whatsapp`.
- **Bloqueios:** novo agendamento e reserva → 422 `PACIENTE_FALECIDO`; a busca de horários traz o bloqueio e nenhum horário; o portal não gera link; a régua de cobrança e o convite de rastreamento pulam o paciente.
- **Anulação** só pelo administrador, com motivo, para registro feito por engano. É final e não desfaz os cancelamentos.

## Consequências
- **Migration 158:** `patient_deaths`, com RLS, política e gatilho (só a anulação muda o registro).
- **API:**
  - `GET /api/v1/patient-deaths`;
  - `POST /patient-deaths` (recepção e administrador);
  - `POST /patient-deaths/:id/revoke` (administrador).
- **Aba "Registro de óbito"** (prefixo `ko`).
- **e2e 98zzzzp.**
