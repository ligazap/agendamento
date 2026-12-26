---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-597: Desfazer engano no dia

## Contexto
Falta ou check-in marcados no paciente errado não tinham volta.

## Decisão
- `POST /appointments/:id/undo {motivo}` (recepção e admin), só no dia do agendamento (422 FORA_DO_DIA).
- Falta: o mesmo horário volta como novo agendamento ligado ao original (refaz financeiro e reservas pelo núcleo da agenda, mesmo com a hora já passada); o original vira "reagendado" com o motivo e a taxa de falta pendente fica isenta. Horário já ocupado → 409 HORARIO_OCUPADO.
- Check-in: volta para confirmado (se tinha confirmação) ou agendado, sem o início; a senha em atendimento volta a aguardar. Cirurgia e infusão iniciada ficam de fora (422).
- Auditoria `falta_desfeita` e `checkin_desfeito`.

## Consequências
- O desfazer não apaga nada: o original e a auditoria contam o que houve.
