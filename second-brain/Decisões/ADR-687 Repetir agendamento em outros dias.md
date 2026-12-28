---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, agenda, recepcao]
---
# ADR-687: Repetir agendamento em outros dias

## Contexto
O agendamento recorrente (ADR-147) cria uma série por dia da semana. Faltava copiar um agendamento já feito para algumas datas, como o Conceive permite.

## Decisão
- Ação "Repetir em outros dias": todo dia útil, por semana, a cada 15 dias, por mês ou nas datas escolhidas, até 12 por vez e um ano à frente.
- Antes de gravar, a tela mostra cada dia: mesmo horário, horário livre mais perto ou sem vaga. Só o mesmo horário já vem marcado.
- Copia paciente, profissional, serviço e convênio. A guia não é copiada: cada data precisa da sua autorização.
- A recepção escolhe se o paciente recebe a confirmação de cada dia.
- Vale para consulta e exame. Quimioterapia usa o plano de ciclos.

## Consequências
- Sem migration. Os agendamentos criados são independentes: mudar um não muda os outros. Para uma série que se altera junto, use o ADR-147.
