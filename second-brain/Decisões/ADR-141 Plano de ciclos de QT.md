---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, quimioterapia, ciclos, central-de-infusao]
---
# ADR-141: Plano de ciclos de QT

## Contexto
A central de infusão agendava cada ciclo de quimioterapia um por um. Ninguém via o plano inteiro do paciente, e adiar um ciclo por toxicidade exigia remarcar os seguintes à mão. O protocolo terapêutico não guardava o intervalo do ciclo nem os dias de aplicação (D1, D8, D15).

## Decisão
- **Ciclo do protocolo:** a farmácia define o intervalo (7 a 84 dias) e os dias de aplicação. Os dias começam no D1, em ordem crescente, dentro do intervalo.
- **Plano por paciente e protocolo:**
  - número de ciclos, primeiro ciclo, D1 do primeiro ciclo e horário preferido;
  - um plano ativo por protocolo.
- **Agenda de todos os ciclos de uma vez:**
  - para cada aplicação, o sistema procura do dia previsto até 3 dias depois, e escolhe o primeiro dia com vaga e o horário mais próximo do preferido;
  - a aplicação fora do dia previsto é informada.
  - Os agendamentos passam pelas mesmas regras da agenda: poltrona, estoque e convênio. Ficam ligados ao plano, com o ciclo e o dia.
- **Adiar:** o ciclo escolhido e os seguintes são remarcados a partir da nova data. Os antigos ficam como reagendados. Um ciclo com aplicação já realizada ou com falta não pode ser adiado.
- **Encerrar:** com motivo; cancela as aplicações futuras.

## Consequências
- **Migration 129:**
  - `therapy_protocols.cycle_days` e `application_days`;
  - `chemo_cycle_plans`;
  - `appointments.cycle_plan_id` e `cycle_day`.
  - Gatilho que só deixa encerrar o plano. RLS e política.
- **API:**
  - `GET /api/v1/chemo-cycles`, `/chemo-cycles/patient` e `/chemo-cycles/:id`;
  - `POST /chemo-cycles`, `/chemo-cycles/:id/postpone` e `/chemo-cycles/:id/close`;
  - `PUT /chemo-cycles/protocols/:id/schedule` (farmácia).
- **Aba "Ciclos de QT"** (prefixo `cy`).
- **e2e 98zzzh.**
