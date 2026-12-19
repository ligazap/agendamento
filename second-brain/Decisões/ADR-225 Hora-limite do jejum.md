---
tipo: decisao
status: aceita
data: 2026-12-19
projeto: "[[LigaSystem]]"
tags: [adr, agenda, preparo]
---
# ADR-225: Hora-limite do jejum

## Contexto
O exame com preparo de jejum (ex.: ultrassom de abdome, 8 h) podia ser marcado no fim da manhã ou à tarde, e o paciente passava horas a mais sem comer. Diabéticos, idosos e pacientes em quimioterapia são os que mais sofrem.

## Decisão
- **Regra por preparo:** o admin define a hora-limite de início para um preparo com jejum, ou uma regra geral para todos os preparos com jejum. A regra do preparo vence a geral; uma ativa de cada, e só é desativada.
- **Busca e marcação:** a busca de horários não oferece o horário que começa depois da hora-limite (hora local do hospital), e a marcação recusa (`JEJUM_FORA_DO_HORARIO`). Vale também no encaixe.
- Sem regra cadastrada, nada muda.

## Consequências
- **Migration 201:** `fasting_cutoffs` (guarda: só desativada).
- **API:** `GET/POST /api/v1/fasting-cutoffs`, `POST /fasting-cutoffs/{id}/deactivate`.
- **Aba "Hora-limite do jejum"** (Regras da agenda), com a hora em vigor por preparo. Auditoria `fasting_cutoff`.
- e2e 98zzzzzzzzg.
