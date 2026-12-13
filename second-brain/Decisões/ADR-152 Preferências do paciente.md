---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, paciente, preferencias]
---
# ADR-152: Preferências de agendamento do paciente

## Contexto
Muitos pacientes só podem vir em certos dias (transporte da prefeitura, trabalho, acompanhante) ou preferem um médico. A recepção perguntava a cada marcação, e o bot e a remarcação em lote ofereciam o primeiro horário livre.

## Decisão
- **Preferências:** um registro por paciente, editável pela recepção, com auditoria.
  - dias da semana;
  - turno (manhã, tarde ou qualquer);
  - profissional;
  - observação.
- **Busca de horários** (recepção e bot, com o paciente identificado):
  - marca cada horário como preferido ou não e põe os preferidos primeiro;
  - não esconde os demais;
  - `preferencias=ignorar` volta à ordem cronológica.
  - O portal mantém a ordem cronológica, porque lista por dia.
- **Remarcação em lote:** propõe primeiro um horário preferido.
- **Bot:** o pedido de lista de espera sem turno informado usa o turno preferido.
- **Sem preferências, nada muda.**

## Consequências
- **Migration 139:** `patient_preferences`, único por paciente, com RLS e política.
- **API:**
  - `GET /api/v1/patient-preferences?prontuario=` e `PUT /patient-preferences`;
  - a busca de horários ganha o parâmetro `preferencias` e os campos `preferencias` e `slots[].preferido`.
- **Aba "Preferências"** (prefixo `pf`). A busca de horários da recepção mostra ★ nos preferidos.
- **e2e 98zzzs.**
