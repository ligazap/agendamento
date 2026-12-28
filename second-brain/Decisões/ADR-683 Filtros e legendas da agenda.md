---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, agenda, interface]
---
# ADR-683: Filtros e legendas da agenda

## Contexto
O Conceive filtra a lista do dia por paciente, situação, turno e legenda, ordena por chegada e tem legendas criadas pela clínica ("Reposição", "Declaração"). O Croft só tinha as situações do sistema.

## Decisão (migration 279)
- **Filtros** na agenda do médico: paciente ou protocolo, situação, turno e legenda, sem nova busca no servidor. Há também a ordem de chegada, a hora em que o paciente chegou e os minutos de espera.
- **Legendas** (`appointment_labels`): o admin cria com nome e uma cor da paleta, que é fechada para manter o contraste nos dois temas. Só são desativadas.
- **No agendamento** (`appointment_label_marks`): uma ativa por vez, posta pela recepção; a troca guarda o histórico.
- A legenda é só visual. Situações como falta, feriado e cancelamento continuam sendo do sistema, porque mudam a agenda, as mensagens e os indicadores.

## Consequências
- A migration precisa ser aplicada **antes** de publicar o código: a agenda do dia lê as tabelas novas.
- Ao remarcar, a legenda não passa para o novo agendamento.
