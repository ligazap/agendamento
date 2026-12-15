---
tipo: decisao
status: aceita
data: 2026-12-15
projeto: "[[LigaSystem]]"
tags: [adr, agenda, ccih, higienizacao]
---
# ADR-215: Precaução de contato na agenda

## Contexto
A CCIH já registra a precaução do paciente (contato, gotículas, aerossóis), mas a agenda não sabia disso: o paciente com germe multirresistente era atendido no meio da manhã e a sala recebia outros pacientes sem a limpeza terminal.

## Decisão
- **Fonte única:** a precaução ativa da CCIH (`patient_precautions`); a protetora não entra.
- **Último horário:** em consultório e sala de exame, o paciente em precaução é o último atendimento ativo da sala no dia (`PRECAUCAO_EXIGE_ULTIMO_HORARIO`).
- **Sala reservada:** depois dele, a sala só recebe outro paciente no mesmo dia com a limpeza terminal de isolamento concluída (aba Higienização) depois do início daquele atendimento (`SALA_RESERVADA_PRECAUCAO`).
- **Fora da regra:** salas de isolamento (cadastro do admin; só desativado), salas coletivas (infusão com poltronas, RPA, coleta) e o centro cirúrgico, que têm o seu próprio fluxo.
- **Painel do dia:** os atendimentos em precaução, a sala, quem vem depois (conflito de marcações antigas) e a limpeza, com o botão para pedir a limpeza terminal.

## Consequências
- **Migration 198:** `isolation_rooms` (guarda: só desativada) e um índice parcial das precauções ativas.
- **API:** `GET/POST /api/v1/isolation-rooms`, `POST /isolation-rooms/{id}/deactivate`, `GET /precaution-appointments?data=`. A verificação roda em `criarAgendamento` (marcação, remarcação, séries).
- **Aba "Precaução na agenda"**. Auditoria `isolation_room`.
