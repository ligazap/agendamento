---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, agendamento, recepcao, regra]
---
# ADR-520: "Realizado" só a partir do dia do atendimento

## Contexto
A regra que impede dois agendamentos no mesmo horário vale só para agendado, confirmado e em atendimento. "Realizado" libera o
horário, o que é certo quando a consulta termina antes. Mas o sistema aceitava "Realizado" num agendamento de um dia futuro: o
horário voltava a ser oferecido (a outro paciente, pelo WhatsApp inclusive) sem que o atendimento tivesse acontecido. Apontado no
ADR-519; o Rauan pediu o bloqueio.

## Decisão
- `changeStatus` recusa "Realizado" quando o dia do agendamento, no fuso do hospital, é depois de hoje:
  `422 REALIZADO_NO_FUTURO`, "Só dá para marcar como realizado a partir do dia do atendimento.".
- No próprio dia vale antes da hora (consulta adiantada). Vale para todos os caminhos: a troca de situação da recepção e o
  fim da teleconsulta.
- A checagem vem antes da tabela de transições, para a mensagem ser a mesma de qualquer situação.
- O e2e agenda em dias futuros e dá alta para conferir estoque, faturamento e laudo: liga `regraRealizado.liberarFuturo`
  (no mesmo processo, sem variável de ambiente; em produção a regra vale sempre) e a desliga na seção 98z… do ADR-520, que
  testa a recusa e que o agendamento segue ativo.
- Teste de tela (seção 5): se a grade abrir num dia futuro, espera a recusa com o aviso; se abrir hoje, "Atendido".

## Consequências
- Sem migration e sem mudança de tela (o aviso usa o toast de erro).
- Cache v26, Novidades 2026-12-za.
