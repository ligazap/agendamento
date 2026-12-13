---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, atraso, whatsapp, recepcao]
---
# ADR-150: Atraso do profissional

## Contexto
Quando o médico atrasa (cirurgia, intercorrência na enfermaria), os pacientes esperam sem previsão, e a recepção liga um por um. O painel de chamada já registra a chegada de cada paciente.

## Decisão
- **Registro:** a recepção registra o atraso do profissional no dia, em minutos (0 a 240) e com o motivo.
  - O último registro do dia vale, e zero encerra o atraso.
  - Repetir o mesmo valor dá 409.
  - O registro não muda (só SELECT e INSERT).
- **Aviso:** os pacientes ainda não atendidos do dia recebem o aviso pelo WhatsApp (evento `appointment.delayed`), com a nova previsão.
  - Ainda não atendidos = agendado ou confirmado, com horário a partir de 1 hora atrás.
  - A recepção pode registrar sem avisar.
- **Painel do dia, por profissional:**
  - o atraso atual e os registros;
  - a previsão de cada paciente;
  - a espera na recepção, desde a chegada (senha do painel de chamada) até a primeira chamada.
- **O atraso é aviso, não remarcação:** os horários dos agendamentos não mudam.

## Consequências
- **Migration 138:** `schedule_delays`, com grants de SELECT e INSERT, RLS e política.
- **API:** `GET /api/v1/schedule-delays?data=` e `POST /schedule-delays`.
- **Aba "Atrasos"** (prefixo `dl`).
- **e2e 98zzzq.**
