# ADR-639 — Reestruturação do menu (Atendimento): Paciente, Recepção, Agenda e Fila

## Contexto
Comparando com o Conceive e o Tasy, os submódulos do Croft estavam agrupados por área. A tela "Recepção e Internação"
(`pacientes`) virou um balaio: juntava cadastro de paciente, operação de balcão/guichê, fila e até a grade da agenda
(~39 telas filhas numa só).

## Decisão (só organização do menu; nenhuma tela ou rota mudou de código)
- **"Recepção e Internação" → "Paciente"** (renomeado também o rótulo da aba no index). Fica só com o que é do paciente:
  cadastro e busca, internação, acompanhantes, óbitos, pré-cadastro, cadastros incompletos, totens, duplicados,
  carteirinhas, aniversariantes, qualidade do cadastro, origem, carências e documentos do atendimento.
- **Novo card "Recepção"** (abre a tela de guichês): operação do balcão — guichês, balcão, permanência, espera por horário,
  passagem de turno, escala e presença, fila do caixa, produtividade, kit 1ª consulta, ligações, modelos de mensagem,
  mapa de salas e pendências de amanhã.
- **Grade foi para a Agenda:** grade da agenda, fechamento do dia, quadro de horários e grades ociosas.
- **Fila de Espera** recebeu o que é de fila: não chegaram, cortesias, avisos, faltas por hora, encerrar fila, recados à
  sala, prioridades e desistências (além de encaixes, chamada, fila virtual e sem hora que já tinha).

## Consequências
- `node scripts/check-navegacao.mjs`: ok (374 telas, 380 entradas; nenhuma tela órfã, inexistente ou em dois lugares).
- Mudança só na fonte única do menu (`public/navegacao.js`) e no rótulo da aba (`public/index.html`); as telas, rotas e o
  banco seguem iguais. Nada de e2e novo (não há rota nova).
- Esta leva fecha os itens 1 e 2 do pedido. A otimização profunda dos módulos (item 3, base Amigo/Tasy) vem em levas de
  10 módulos cada.
