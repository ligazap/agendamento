---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, profissional, whatsapp]
---
# ADR-177: Limite diário por profissional

## Contexto
A grade do médico tem mais horários do que ele consegue atender bem em certos dias (ambulatório de pesquisa, dia de cirurgia à tarde). O bot preenchia todos os horários e o médico atrasava.

## Decisão
- **Regra** (administrador): profissional, dias da semana, turno (dia inteiro, manhã antes das 12h ou tarde) e o máximo de atendimentos. Uma regra ativa por profissional e turno; dia e turno valem juntos.
- **Contam** agendado, confirmado, em atendimento e realizado. O encaixe não conta nem é barrado; as séries não seguem o limite.
- **Bot e portal:** o turno cheio some da busca, e a marcação → 422 `LIMITE_DIARIO_PROFISSIONAL`.
- **Equipe:** vê o horário marcado (`limite_diario`: usados e máximo; ⛔ na tela) e só marca com `limite_dispensa` (justificativa), que fica nos avisos do financeiro.

## Consequências
- **Migration 163:** `professional_daily_limits`, com RLS, política e gatilho.
- **API:**
  - `GET /api/v1/daily-limits` (com o uso de hoje);
  - `POST /daily-limits` e `/:id/deactivate` (administrador).
- **Aba "Limite diário"** (prefixo `kl`) e o campo de justificativa no formulário de agendamento.
- **e2e 98zzzzr.**
