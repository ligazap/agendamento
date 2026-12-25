---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-538: Alertas do paciente

## Contexto
Necessidades como intérprete, risco de queda ou cadeira de rodas não apareciam ao agendar.

## Decisão
- `patient_flags` com tipos fixos (intérprete, libras, cadeira de rodas, maca, risco de queda, prioridade legal, acompanhante obrigatório, comportamento, outro com nota); um ativo por tipo.
- Chips na ficha (com retirar) e no Novo agendamento ao escolher o paciente.

## Consequências
- A equipe se prepara antes da chegada.
