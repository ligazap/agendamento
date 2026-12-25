---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-573: Contato conferido

## Contexto
Telefone e endereço envelheciam sem ninguém conferir.

## Decisão
- `patients_data.contact_checked_at/by`: `POST /patients/:id/contact-checked` (recepção e admin), auditado.
- A ficha mostra "Contato nunca conferido" ou "conferido há mais de 12 meses" com o botão "Conferi".

## Consequências
- A data aparece no cadastro do paciente (`contato_conferido_em`).
