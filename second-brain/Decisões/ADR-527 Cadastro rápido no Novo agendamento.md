---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes, agendamento]
---
# ADR-527: Cadastro rápido no Novo agendamento

## Contexto
Ao agendar um paciente novo, a recepção saía do Novo agendamento para cadastrar.

## Decisão
- **"+ Cadastro rápido do paciente"** no Novo agendamento abre o formulário em modo rápido:
  - só a Identificação aberta;
  - os outros blocos recolhidos;
  - o CPF ou o nome digitado na busca já preenchido.
- **Ao salvar,** o paciente já fica escolhido.
- **Paciente com cadastro incompleto:** um aviso "Cadastro incompleto: falta …" com o botão Completar.

## Consequências
- Agenda-se no mesmo lugar, com a duplicidade (ADR-526) conferida antes de gravar.
