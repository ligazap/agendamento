---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, troca]
---
# ADR-205: Troca de horário entre pacientes

## Contexto
Dois pacientes com o mesmo procedimento às vezes querem trocar de horário entre si (um não pode de manhã, o outro prefere). A recepção cancelava e remarcava à mão, com risco de perder uma das vagas para outra pessoa no meio.

## Decisão
- **Troca atômica:** numa só transação, os dois agendamentos são travados (na ordem do protocolo, contra impasse), liberados sem chamar a fila de espera e recriados trocados. Se um lado falha, nada muda.
- **Regras:** mesmo procedimento; pacientes diferentes; horários diferentes e futuros; nenhum dos dois em série; ambos ativos.
- **Consentimento:** a recepção registra como cada paciente concordou (3 a 200 caracteres), com motivo opcional.
- **Registro imutável:** `appointment_swaps`, um por agendamento original (não se troca duas vezes o mesmo).
- **Aviso:** evento `appointment.swapped` com os dois lados.

## Consequências
- **Migration 189:** tabela `appointment_swaps` com gatilho de guarda, RLS e grants.
- **API:** `GET /api/v1/appointment-swaps` (equipe) e `POST /appointment-swaps` (recepção e admin, com idempotência).
- **Aba "Troca de horário"** e auditoria `appointment_swap:troca`.
