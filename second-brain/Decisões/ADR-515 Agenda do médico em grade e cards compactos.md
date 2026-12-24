---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, agenda, agendamento, interface]
---
# ADR-515: Agenda do médico em grade e cards compactos

## Contexto
O Rauan mandou dois prints de referência:
- a grade do dia do app React (`web/src/features/agendamento/grade.tsx`, ADR-224): "quero o agendamento desta forma";
- o cabeçalho dessa grade: "quero que o card não seja grande, apenas equivalente ao tamanho e formato" dele.

O card do ADR-514 era alto: próximos horários, marcados do dia e botões.

## Decisão
- **Cards compactos:**
  - Uma faixa por médico (ou sala) do dia, com duas linhas:
    - nome · especialidade · sala e andar, e os contadores (vagas, livres, ocupadas, bloqueadas);
    - dia da semana e data · serviço · duração · convênio e plano.
  - O clique (ou Enter) abre a agenda do médico. Sem vaga para o serviço buscado, a faixa avisa e não abre.
- **Agenda do médico em grade** (port de `GradeDoDia` para o site):
  - **Cabeçalho:** o mesmo do card, com a legenda das situações.
  - **Grade:** junta `GET /schedule-day` (livres, ocupados, bloqueados) com os livres que `GET /availability` oferece para o
    serviço. Um livre só ganha "Agendar" quando a busca o oferece, porque assim valem a duração e as regras do serviço.
  - **Colunas:** Hora/Consultório, Situação (pílula na cor da situação), Paciente/protocolo, Idade/Prontuário,
    Serviço/Duração, Convênio/Plano e Ações. Hora, Situação e Paciente ordenam; na ordem por paciente, os horários sem
    paciente ficam no fim.
  - **Ações dos ocupados:** "Ver detalhes" e o menu "Ações", com as mesmas ações da antiga lista do dia (`acoesDe`).
    Falta e Cancelar ficam em vermelho. O menu fecha com Esc ou com um clique fora e fica fixo na tela, sem ser cortado
    pela tabela.
  - **Coluna Ações:** fica fixa à direita quando a tabela rola para o lado em telas menores.
  - **Duas agendas no dia (ADR-513):** o seletor fica entre o cabeçalho e a grade.
  - **Contadores:** os do servidor; com mais de uma agenda no dia, os da agenda escolhida.
- A "Agenda completa do dia" (em `<details>`) e os botões de horário do prestador deram lugar à grade. Sem prestador
  (sala ou equipamento), continuam os botões de horário.
- Card, médico escolhido e grade usam a mesma agenda (`nvAgendaDoProf`): a do serviço escolhido ou, sem ele, a consulta
  comum antes de pareceres e retornos.
- Sem mudança de API nem migration.

## Correção junto
O e2e de "quimioterapia antes do PET-CT" (ADR-251) marcava o PET-CT na primeira quarta-feira depois de 28 dias e a
quimioterapia entre 20 e 25 dias à frente. Em 24/12/2026, as duas datas ficaram exatamente 14 dias uma da outra, e o
aviso vale só para menos de 14. Agora a quimioterapia fica de 3 a 9 dias antes do PET-CT, em qualquer data.

## Consequências
- Testes:
  - e2e completo verde;
  - Playwright: faixa de ~90 px, grade com Agendar, Ver detalhes, Ações e menu, ordenação, Detalhes abrindo o modal, tema escuro.
- Prints 9 a 12 em `docs/prints/agenda-unificada/`.
