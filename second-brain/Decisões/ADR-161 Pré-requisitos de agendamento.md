---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, pre-requisito, exames]
---
# ADR-161: Pré-requisitos de agendamento

## Contexto
Alguns atendimentos dependem de outro feito antes: a quimioterapia exige o hemograma recente, a tomografia com contraste exige a função renal. Sem o exame, o paciente chegava e o atendimento era remarcado.

## Decisão
- **Regra:** o procedimento exige outro, nos N dias anteriores (1 a 365).
  - Modo **avisar** ou **bloquear**, com uma observação.
  - Uma regra ativa por par de procedimentos. Criada e desativada pelo administrador; a desativação é final.
- **Atendido:** existe o procedimento exigido realizado, ou marcado antes do horário, dentro do prazo.
- **Na marcação:**
  - Avisar: a marcação segue, com o aviso no agendamento.
  - Bloquear: o bot e o portal não marcam (422 `PRE_REQUISITO_PENDENTE`). A equipe só marca com a dispensa justificada (`prerequisito_dispensa`, 10 a 300 caracteres), que vai para o aviso e para a auditoria.
  - Nas séries (ciclos, radioterapia, recorrente, jornada), o bloqueio vira aviso: os exames de cada etapa ainda serão marcados.
- **Busca de horários:**
  - A equipe vê a situação de cada pré-requisito.
  - No canal automático, o pré-requisito de bloqueio pendente barra a busca. A avaliação usa o primeiro dia buscado.
- **Checagem avulsa:** o paciente, o procedimento e a data.

## Consequências
- **Migration 147:** `scheduling_prerequisites`, com RLS, política e gatilho.
- **API:**
  - `GET /api/v1/scheduling-prerequisites` (com as dispensas de 30 dias) e `/check`;
  - `POST /scheduling-prerequisites` e `/:id/deactivate` (administrador);
  - o campo `prerequisito_dispensa` em `POST /appointments` e `resultados[].pre_requisitos` na busca.
- **Aba "Pré-requisitos"** (prefixo `xq`), aviso na busca e o campo de dispensa no formulário de agendamento.
- **e2e 98zzzzb.**
