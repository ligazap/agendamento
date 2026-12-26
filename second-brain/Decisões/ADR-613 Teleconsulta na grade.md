---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, agenda]
---
# ADR-613: Teleconsulta na grade

## Contexto
A teleconsulta (ADR-089) era feita consulta por consulta, pela recepção, depois de marcar.

## Decisão
- Coluna `schedule_templates.telehealth` (só consulta). A busca devolve `modalidade` em cada horário; o Novo agendamento e o portal mostram "vídeo".
- A consulta marcada num bloco de teleconsulta, por qualquer canal, já nasce teleconsulta: sala de vídeo e link enviado ao paciente (evento `appointment.telehealth`).

## Consequências
- O link usa `PUBLIC_BASE_URL` (ou a URL externa do Render).
- Editar um bloco liga ou desliga a teleconsulta dali em diante.
