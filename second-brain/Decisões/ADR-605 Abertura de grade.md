---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-605: Abertura de grade

## Contexto
A grade dos médicos (`schedule_templates`) só nascia pelo seed ou pelo mutirão: não havia como abrir, copiar, ajustar ou encerrar a agenda de um profissional pela interface, como no Amigo e no Tasy.

## Decisão
- Assistente simples: médico, sala, dias da semana, das/até, intervalo, vigência e procedimentos opcionais. `POST /schedule-grid/preview` mostra os horários de cada dia, o total por semana e a sobreposição (mesmo médico ou mesma sala no mesmo horário).
- `POST /schedule-grid` cria um bloco por dia, ligados por `grid_group`; sobreposição → 409 `GRADE_SOBREPOSTA`. Vigência no passado → 422.
- `PATCH /schedule-grid/:id` ajusta horário, intervalo, sala, procedimentos ou WhatsApp; `POST /schedule-grid/:id/end` encerra um dia ou o grupo inteiro; `POST /schedule-grid/copy` copia a grade vigente de outro médico (outra sala e data de início opcionais).
- Os agendamentos já marcados não mudam: editar e encerrar devolvem `fora_da_grade`, e a tela aponta a Remarcação em lote. A grade do mutirão continua só no mutirão.

## Consequências
- A busca de horários (`findSlots`) não mudou: lê a mesma tabela.
- Tela "Grade dos médicos" na Recepção.
