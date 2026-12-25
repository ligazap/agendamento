---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-580: Avisos na TV

## Contexto
O hospital queria divulgar avisos (vacinação, horário de visita) nas TVs da recepção.

## Decisão
- Tabela `panel_notices`: texto (até 160), TV (ou todas), início e fim (até um ano), ativo.
- `GET/POST /panel-notices`, `POST /panel-notices/:id/deactivate` (admin cria e desativa).
- O painel mostra os avisos do dia numa faixa fixa abaixo do cabeçalho (sem rolagem: a TV se atualiza a cada poucos segundos).

## Consequências
- O painel segue sem script (exceto o de voz já existente).
