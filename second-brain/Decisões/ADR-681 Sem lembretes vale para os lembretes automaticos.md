---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, pacientes, whatsapp, lembretes]
---
# ADR-681: "Sem lembretes" vale para os lembretes automáticos

## Contexto
O filtro do ADR-552 procurava o id do paciente no evento, e nenhum lembrete o traz. Quem pediu para não receber continuava recebendo. O teste usava um evento montado à mão, com o id, e não pegou o defeito.

## Decisão (migration 278)
- O gatilho acha o paciente também pelo agendamento ou pelo prontuário. Continuam barrados os da lista do ADR-552: 2 dias antes, véspera, do dia, acompanhante, retorno e pós-atendimento. Cada um fica registrado.
- **Seguem saindo** o aviso de liberação da vaga e a pergunta do preparo: sem o primeiro, o paciente perderia a vaga sem saber.
- Lembrete do dia: quem não recebeu aparece como "pediu sem lembretes", e a vaga não é liberada por falta de resposta.
- Orientações pós-atendimento: a tela avisa que não foram enviadas e pede para entregar impressas.

## Consequências
- A aba Comunicações da ficha passa a mostrar também os avisos do agendamento, que não tinham o paciente identificado. Os anteriores não são preenchidos.
