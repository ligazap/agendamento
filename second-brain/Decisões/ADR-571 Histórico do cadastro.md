---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-571: Histórico do cadastro

## Contexto
Não dava para saber quem trocou o telefone ou o nome do paciente.

## Decisão
- `GET /patients/:id/registration-history`: cadastro, alterações (campo a campo, de e para), contato conferido, restrição e unificação, a partir da auditoria; CPF e telefones já são gravados mascarados.
- Na ficha: menu Mais → Histórico do cadastro.

## Consequências
- Alterações anteriores à auditoria campo a campo não aparecem.
