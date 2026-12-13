---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, mutirao, lista-de-espera, whatsapp]
---
# ADR-182: Mutirão de atendimento

## Contexto
Para zerar filas (catarata, consultas de oncologia), o hospital abre dias extras. A grade era criada à mão e os pacientes da lista de espera eram chamados um a um por telefone, sem medir quem veio.

## Decisão
- **Mutirão** (administrador): nome, procedimento (consulta ou exame), profissional (obrigatório na consulta), sala, data, horário e intervalo. Ele cria uma grade de um dia só (`schedule_templates` com validade no dia), que entra na busca normal do bot, do portal e da equipe.
- **Convocação em lote** (recepção e administrador): quem aguarda aquele procedimento (ou a especialidade) na lista de espera recebe o convite pelo LigaZap (evento `task_force.invitation`, com `mensagem_whatsapp` e `waitlist_id`), por prioridade e ordem de chegada, até as vagas livres. A entrada da lista vira "notificado". Ficam de fora: óbito, sem WhatsApp, já convidado e data desejada antes do mutirão. Há simulação.
- **Adesão:** convidados que marcaram no mutirão, por paciente.
- **Cancelar** (administrador, com motivo) desativa a grade, só sem agendamento ativo no mutirão.

## Consequências
- **Migration 168:** `task_forces` e `task_force_invitations`, com RLS, política e gatilhos (o convite não muda; o mutirão só é cancelado).
- **API:**
  - `GET /api/v1/task-forces`; `POST /task-forces` (administrador);
  - `POST /task-forces/:id/invite` (`limite`, `simular`) e `GET /task-forces/:id/invitations`;
  - `POST /task-forces/:id/cancel` (administrador).
- **Aba "Mutirão"** (prefixo `km`).
- **e2e 98zzzzw.**
