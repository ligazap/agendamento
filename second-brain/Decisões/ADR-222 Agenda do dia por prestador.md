---
tipo: decisao
status: aceita
data: 2026-12-16
projeto: "[[LigaSystem]]"
tags: [adr, ui, agenda]
---
# ADR-222: Agendas do dia por prestador e agenda completa do dia

## Contexto
Depois da [[ADR-221 Agendamento ambulatorial]], o Rauan mandou mais três telas de referência de outro sistema: a agenda do dia
de um prestador (cada horário com a situação em cores e legenda), os cards de agendas disponíveis num dia (um por prestador,
com CRM, local, especialidade, vagas totais, livres e bloqueadas e os próximos horários) e o histórico de agendamentos do
paciente. Usamos só o layout e o fluxo; marca, textos e dados das telas de origem (que tinham pacientes reais) não entram.
O histórico do paciente fica em outro PR.

## Decisão
Uma rota de leitura, sem migration: **`GET /schedule-day?dia=&tipo=&profissional_id=&especialidade=`** (equipe), calculada
da grade (`schedule_templates`), dos agendamentos, dos bloqueios (`schedule_blocks`), das reservas (`slot_holds`) e da fila
(`queue_tickets`).
- **Linhas do dia:** cada horário da grade, no passo da grade, é livre, bloqueado (com o motivo), reservado ou ocupado.
  O agendamento fora da grade entra como linha própria (encaixe); o que ocupa mais de um horário aparece como "continua".
- **Situação:** realizado → atendido; faltou; em atendimento (no agendamento ou na senha); senha aguardando ou chamada →
  **presente**; confirmado; agendado. Cancelados e reagendados somem e o horário volta a ser livre.
- **Totais por prestador:** vagas = livres + ocupadas + bloqueadas + reservadas (horário livre que já passou não conta como
  livre). Próximos horários: os 4 primeiros livres a partir de agora.
- **Privacidade:** sem `profissional_id`, a rota devolve só os cards (sem dado de paciente). Com ele, as linhas trazem
  paciente, idade, sexo, prontuário, serviço e plano.
- **Tela (Novo agendamento):** depois de Buscar, o bloco **Agendas do dia por prestador** mostra os cards do dia (a primeira
  vaga, ou o dia escolhido no calendário); o horário do card abre a agenda e agenda pelo `GET /availability` de sempre (com
  cobertura e regras); "Ver a agenda do dia" abre, embaixo dos horários, a **agenda completa do dia** com legenda de cores e
  o botão Agendar nos horários livres.

## Fora desta etapa (precisa de dado novo)
Status "Aguardando pagamento" e "Aguardando assistência" (falta a regra), unidade, setor, subespecialidade, município, nome
social e acomodação. Cada um pede migration ou definição do Rauan.

## Consequências
- O card mostra todos os prestadores com grade no dia; o horário só agenda se couber no serviço buscado (duração e regras).
- A rota faz 7 a 9 consultas, abaixo do teto de 30 da seção 99 do e2e.
