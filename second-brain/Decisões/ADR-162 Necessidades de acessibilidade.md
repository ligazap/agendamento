---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, acessibilidade, recepcao]
---
# ADR-162: Necessidades de acessibilidade

## Contexto
A recepção só descobria na chegada que o paciente precisava de intérprete de Libras, cadeira de rodas ou maca. O preparo atrasava o atendimento e expunha o paciente.

## Decisão
- **Registro por paciente:** as necessidades de uma lista fixa e uma observação de até 300 caracteres.
  - Lista: intérprete de Libras, cadeira de rodas, maca, acompanhante obrigatório, baixa visão, deficiência auditiva, pessoa obesa, TEA e mobilidade reduzida.
  - Registrado pela recepção ou pelo administrador, com auditoria de antes e depois. O paciente do registro não muda.
- **Na busca de horários e no agendamento:** a equipe vê as necessidades. O bot e o portal, não.
- **Lista do dia:** os atendimentos marcados de pacientes com necessidades, com horário, sala, andar e profissional, e o total por necessidade, para a recepção preparar.

## Consequências
- **Migration 148:** `patient_accessibility`, com RLS, política e gatilho.
- **API:**
  - `GET /api/v1/accessibility`, `/accessibility/patient?prontuario=` e `/accessibility/day?data=`;
  - `PUT /accessibility` (recepção e administrador);
  - o campo `acessibilidade` no agendamento e em `resultados[]` da busca da equipe.
- **Aba "Acessibilidade"** (prefixo `ab`) e avisos na busca e no agendamento.
- **e2e 98zzzzc.**
