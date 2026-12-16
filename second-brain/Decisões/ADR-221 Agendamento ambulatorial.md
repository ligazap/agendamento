---
tipo: decisao
status: aceita
data: 2026-12-16
projeto: "[[LigaSystem]]"
tags: [adr, ui, agenda]
---
# ADR-221: Novo agendamento no formato de agendamento ambulatorial

## Contexto
A tela **Novo agendamento** tinha um formulário estreito à esquerda (tipo, procedimento, paciente, convênio, De/Até) e, à
direita, blocos de avisos seguidos de botões de horário de vários dias e profissionais misturados. O Rauan mandou como
modelo a tela de agendamento ambulatorial de outro sistema: filtros em duas linhas no topo, calendário do mês à esquerda e a
lista de agendas disponíveis (especialidade, prestador, serviço, plano) com filtro "TODOS" por coluna. Usamos só o layout e o
fluxo; marca, textos, endereços e código da tela de origem não entram no LigaSystem.

## Decisão
Só interface (`public/index.html`, `public/app.js`, `public/agendamento.css` novo); a API e o banco não mudam.
- **Filtros no topo, em duas linhas.** Paciente (busca por CPF, nome ou telefone; nome, nascimento e CNS aparecem preenchidos,
  só leitura), convênio e plano. Depois tipo, **especialidade** (obrigatória, ou um procedimento), procedimento, protocolo
  (infusão), prestador, período, **Limpar filtros** e **Buscar**. Procedimentos e prestadores seguem a especialidade escolhida.
- **Fluxo em três passos, tudo pelo `GET /availability`:**
  1. *Buscar* lista as **agendas com vaga** no mês: uma linha por serviço (procedimento) e prestador, com especialidade, plano
     (e "não coberto" quando for o caso) e a próxima vaga. Cada coluna tem o filtro TODOS.
  2. *Escolher uma agenda* marca no calendário os **dias com vaga** dela (verde); hoje, dia escolhido e feriados nacionais
     (`/holidays`) têm marca própria.
  3. *Escolher um dia* mostra os **horários** daquele dia; o clique abre o mesmo formulário de agendamento de antes (tipo de
     consulta, guia, dispensas, duplicidade e restrição com justificativa).
- **Mês do calendário = período da busca** (de hoje, ou do dia 1, até o fim do mês). As setas do calendário trocam o mês e
  refazem a busca. Os campos De/Até saíram da tela; a jornada multidisciplinar usa o mesmo período.
- **Avisos ao lado do calendário.** Cobertura, estoque, preparo, retorno, preferências, pré-requisitos, intervalos, janela,
  acessibilidade e avisos da agenda vão para a aba **Avisos** (com o número de alertas); a aba **Feriados** lista os do mês.
- Encaixe, jornada multidisciplinar e "aceita particular" continuam, numa faixa abaixo dos filtros.

## Fora desta etapa
Do modelo ficaram de fora o que o LigaSystem ainda não guarda: unidade, setor, subespecialidade e sexo biológico no cadastro
do paciente. Entram quando existirem no banco (cada um pede migration). "Agendamento múltiplo" também fica para depois.

## Consequências
- A descoberta de agendas usa até 100 horários (12 por dia) do mês; uma agenda que só tenha vaga depois disso aparece ao
  escolher o prestador no filtro. Os dias com vaga e os horários vêm de buscas próprias de cada agenda.
- Abaixo de 1100 px o calendário vai para cima da lista; no celular, tudo em uma coluna.
