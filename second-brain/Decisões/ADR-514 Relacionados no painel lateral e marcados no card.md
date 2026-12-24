---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, agenda, agendamento, navegacao, interface]
---
# ADR-514: Relacionados no painel lateral e marcados do dia no card do médico

## Contexto
Depois do ADR-513, o Rauan não gostou de duas coisas:
- clicar num Relacionado troca a tela inteira e a atual some;
- o vínculo entre o Novo agendamento e a Agenda (o bloco "Agendamentos do dia" no fim da tela).

Entre as opções (painel lateral, abas no topo, menu "Ir para", nova janela), escolheu o **painel lateral**. Para os
agendamentos do dia, escolheu **dentro do card do médico**.

## Decisão
- **Painel lateral (gaveta):**
  - O Relacionado abre à direita, por cima da tela atual, que continua lá e preenchida.
  - A seção da outra tela é levada para o painel e devolvida ao lugar ao fechar (✕, Esc ou o fundo). Trocar de tela
    pelo menu também fecha o painel antes.
  - "Abrir em tela cheia" fecha o painel e navega para a tela.
  - Os dados vêm do mesmo carregador da troca de tela (`carregarAba` em app.js, passado a `iniciarTelas`).
  - A Agenda não aparece nos Relacionados do Novo agendamento, porque é a mesma tela.
- **Só o Novo agendamento:**
  - Sai o bloco "Agendamentos do dia" (lista, grade, mês e horários de pico). O mapa de calor segue nos atalhos.
  - Com especialidade, cada card de "Médicos que atendem no dia" mostra os **marcados no dia** com as ações da antiga
    lista (Detalhes, Confirmar, Chegada, Check-in, Falta, Cancelar, Realizado, Validar prescrição, Autorizar guia).
    Cancelados e remarcados ficam no histórico.
  - Sem médico (sala, equipamento), o card agrupa pela sala.
  - Com o médico escolhido, a agenda completa do dia dele traz as mesmas ações em cada paciente.
  - Depois de cada ação, os cards e a agenda aberta são redesenhados.
- **API:** `GET /appointments` passa a devolver `profissional_id` (campo novo, compatível). Sem migration.
- A entrada Agenda do menu e os atalhos (Consultório, Central de Infusão, Exames, Farmácia) abrem o Novo agendamento
  no tipo certo.

## Consequências
- A visão em grade por sala e o calendário de ocupação do mês saíram desta tela. Continuam em Mapa de ocupação,
  Agenda do profissional e Calendário do profissional, que agora abrem no painel lateral.
- O painel vale para todas as telas com Relacionados.
- Testes:
  - e2e: `profissional_id` na lista do dia.
  - Playwright: card com marcados e ações, Detalhes abrindo o modal, agenda do médico com ações.
  - Painel: abrir e fechar mantendo a tela preenchida, tela cheia, menu fechando o painel, tema escuro.

## Atualização (ADR-515)
Os marcados saíram do card, que virou uma faixa compacta: os pacientes e as ações ficam na agenda do médico em grade.
