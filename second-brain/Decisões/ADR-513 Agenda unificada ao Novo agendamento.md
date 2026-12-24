---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, agenda, agendamento, interface]
---
# ADR-513: Agenda unificada ao Novo agendamento, no próprio site

## Contexto
O Rauan pediu, com prints de referência (Agendamento ambulatorial e Histórico de agendamento):
- na consulta, os médicos que atendem no dia logo ao escolher a especialidade;
- a agenda do médico ao escolher o médico, com escolha quando ele tem duas agendas no mesmo dia;
- filtros que mudam com o tipo (consulta, exame, cirurgia, medicação);
- a Agenda junto do Novo agendamento;
- tudo no site, sem abrir o app React (ADR-224) num iframe, inclusive o histórico de agendamento.

## Decisão
- **Sem iframe:** o Novo agendamento deixa de abrir `/app/embutido/agendamento`. O formulário do site é a tela. O app em
  `/app/` continua publicado, mas o site não o abre mais.
- **Uma tela só:** a aba Agenda abre o Novo agendamento e rola até o bloco **Agendamentos do dia** (a antiga lista da Agenda,
  com lista, grade, mês, horários de pico e as ações). O dia do bloco acompanha o dia clicado no calendário e o tipo
  acompanha o tipo do agendamento. Rotas e atalhos antigos (`#/agenda`, Central de Infusão, Exames, Farmácia e
  Consultório com o tipo) continuam funcionando.
- **Consulta:**
  - Ao escolher a especialidade, a busca roda sozinha. Os cards **Médicos que atendem no dia** mostram o dia escolhido no
    calendário (ou o primeiro com vaga).
  - Ao escolher o médico, a busca roda e abre a agenda dele (no dia escolhido, se tiver vaga, ou no primeiro com vaga).
    Sem tipo de consulta escolhido, abre a primeira consulta antes de pareceres e retornos.
- **Duas agendas no dia:** `GET /schedule-day` devolve, por prestador, a lista `agendas` (uma por grade do dia: sala,
  andar, início, fim, vagas e livres) e o `agenda_id` de cada horário da grade. Com mais de uma, a tela pede a escolha
  antes dos horários; os horários livres e a agenda completa do dia mostram só a agenda escolhida. Sem migration.
- **Filtros por tipo:**
  - Consulta: Especialidade (obrigatória), Tipo de consulta, Médico.
  - Exame: Área (opcional), Exame (obrigatório), Executante (opcional).
  - Cirurgia: Especialidade cirúrgica, Cirurgia, Cirurgião.
  - Medicação: Especialidade (opcional), Medicação / infusão, Protocolo terapêutico (obrigatório), sem prestador.
  - A dica da tela muda com o tipo.
- **Calendário:** todo dia é clicável. Com agenda escolhida e vaga, mostra os horários; nos outros dias, os médicos do dia
  e a lista do dia.
- **Histórico de agendamento em página** (`#/historicoag`, tela interna sem item no menu):
  - voltar e trilha (Início > Detalhes do paciente > Histórico de agendamento);
  - identificação: nº arquivo, CPF, convênio, acomodação, CNS, nome completo e nome social;
  - grade com ordenação em cada coluna, filtro TODOS, filtro pelo dia da atualização, Detalhes e Comprovante;
  - total de registros.
  Abre pelo paciente escolhido no Novo agendamento e pelo botão Histórico de Pacientes. A rota de dados é a de sempre
  (`GET /patients/:id/appointments`, ADR-223).

## Consequências
- O app React segue no repositório e publicado, mas o agendamento do dia a dia é o do site.
- A tela de referência tem unidade, setor e subespecialidade no filtro. O LigaSystem ainda não guarda esses dados, e cada
  um pede migration (como no ADR-221).
- Testes: e2e com prestador de duas grades no mesmo dia (`agendas` e `agenda_id`); Playwright no fluxo da consulta, nos
  rótulos por tipo, no calendário e no histórico (claro e escuro). Prints em `docs/prints/agenda-unificada/`.

## Atualização (ADR-514)
O bloco "Agendamentos do dia" saiu: os marcados do dia, com as ações, ficam no card de cada médico e na agenda dele.
