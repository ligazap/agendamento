---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, portal, whatsapp, ligazap]
---
# ADR-199: Convite para marcar pelo portal

## Contexto
O médico pede "volte em 30 dias com os exames", mas a recepção não sabe quando o paciente pode vir. Ligar várias vezes para combinar o horário toma tempo. O portal (ADR-095) já marca sozinho, mas o paciente não sabe o que deve marcar.

## Decisão
- **Convite:** a equipe escolhe o paciente (pelo prontuário), o procedimento, a validade (1 a 60 dias) e um recado.
  - Só valem consulta ou exame ativos e marcáveis pelo bot (`bot_bookable`), as mesmas regras do portal. Outro procedimento dá 422.
  - Há um convite pendente por paciente e procedimento.
- **Envio:** gera o link do portal (o link anterior do paciente deixa de valer) e manda o evento `booking.invitation`, com o link e a mensagem. Sem WhatsApp no cadastro, a equipe copia o link.
- **Portal:** o card "Convites para marcar" leva direto à marcação do procedimento. Quando o paciente marca pelo portal, o convite fica "agendado", com o protocolo, e some do card.
- **Situação na lista:**
  - pendente;
  - vencido;
  - agendado;
  - marcado por outro canal (agendamento do mesmo procedimento depois do convite);
  - cancelado.

## Consequências
- **Migration 183:** `booking_invites`, com RLS, guarda e um convite pendente único por paciente e procedimento.
- **API:** `GET|POST /api/v1/booking-invites` e `POST /booking-invites/{id}/cancel`.
- **Portal:** os convites entram na consulta já existente dos pedidos de privacidade, sem consulta a mais no painel.
