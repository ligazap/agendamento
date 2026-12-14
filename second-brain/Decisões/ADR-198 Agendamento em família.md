---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, whatsapp, ligazap]
---
# ADR-198: Agendamento em família

## Contexto
Mães com dois ou três filhos, ou casais, pedem horários seguidos com o mesmo profissional no mesmo dia. A recepção e o bot marcavam um por um: os horários se espalhavam e cada um gerava um aviso.

## Decisão
- **Busca (`GET /family-slots`):** procura blocos de 2 a 6 horários seguidos, no mesmo dia e com o mesmo profissional.
  - Cada horário começa quando o anterior termina, com folga de até 10 min. A grade pode andar em passos menores que a duração.
  - O período é de até 31 dias e a resposta traz até 10 blocos.
  - Valem as regras da busca comum: grade, bloqueios e canal.
- **Marcação (`POST /appointments/family`):** um agendamento comum por pessoa, todos na mesma transação.
  - Valem as regras de sempre: cobertura, conflitos, limites e o bloqueio por débito.
  - Basta um falhar, ou haver paciente repetido, para nada ficar marcado.
  - O grupo fica em `family_bookings`.
- **Aviso único:** o evento `appointment.family_booked` vai ao responsável, com os horários de todos e o preparo. Os avisos individuais de criação são suprimidos.
- **Bot:** informa `contato.telefone` (quem fala no WhatsApp). Cada paciente é achado pelo CPF, com o telefone do responsável.

## Consequências
- **Migration 182:** `family_bookings` (2 a 6 agendamentos, contato), com RLS e uma guarda que não deixa alterar.
- **Interface:** a aba "Agendamento em família" busca os blocos, marca com os prontuários e lista os grupos.
