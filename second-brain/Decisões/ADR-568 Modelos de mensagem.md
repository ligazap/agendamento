---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-568: Modelos de mensagem

## Contexto
Cada atendente escrevia a mesma mensagem de um jeito para o WhatsApp manual.

## Decisão
- `message_templates` (admin): nome único, categoria e texto com {nome}, {data}, {hora}, {medico}, {servico}, {sala}, {protocolo} e {hospital}; variável desconhecida → 400.
- `POST /message-templates/:id/render` com o paciente (e o agendamento) devolve o texto e o link wa.me; modelo com variável de agendamento sem agendamento → 422.
- A mensagem enviada entra nas comunicações da ficha (tipo "modelo").

## Consequências
- O envio continua manual (wa.me), sem custo de API.
