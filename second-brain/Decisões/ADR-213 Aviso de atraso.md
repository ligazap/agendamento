---
tipo: decisao
status: aceita
data: 2026-12-15
projeto: "[[LigaSystem]]"
tags: [adr, agenda, whatsapp, portal]
---
# ADR-213: Aviso de atraso

## Contexto
O paciente atrasado ligava para a recepção ou simplesmente chegava tarde. A recepção não sabia se segurava o horário, e o atraso grande travava a agenda do profissional.

## Decisão
- **Tolerância** (só admin): por procedimento (5 a 60 minutos) ou a padrão do hospital; sem regra, 15 minutos. Uma ativa por procedimento; só é desativada.
- **Aviso** pelo bot (com o telefone ou CPF do titular), pelo portal ("Vou me atrasar") ou pela recepção, nas 12 horas antes do horário (ou até 1 hora depois). Um aviso por agendamento: o segundo, ainda aberto, atualiza os minutos.
- **Dentro da tolerância:** o horário fica mantido e a recepção vê o aviso no painel do dia.
- **Fora dela:** até 3 horários do mesmo profissional e procedimento a partir da chegada prevista (hoje ou nos próximos 7 dias), com `slot_token` e a mensagem pronta para o WhatsApp. O paciente remarca ali mesmo (`HORARIO_ANTES_DA_CHEGADA` e `HORARIO_DIFERENTE` protegem a escolha), como na antecipação: a remarcação sai pela equipe, sem a antecedência mínima do bot. Ou a recepção decide receber assim mesmo ("mantido").

## Consequências
- **Migration 196:** `late_tolerances` e `late_arrival_notices` (guardas: tolerância só desativada; aviso resolvido não muda).
- **API:** `GET/POST /api/v1/late-tolerances`, `POST /late-tolerances/{id}/deactivate`, `POST /appointments/{id}/late`, `POST /late-notices/{id}/reschedule` e `/keep`, `GET /late-notices?data=`.
- **Aba "Aviso de atraso"** e formulário no portal. Auditoria `late_tolerance` e `late_arrival_notice`.
- O atraso do profissional continua na aba "Atrasos" (pontualidade); este é o atraso avisado pelo paciente.
