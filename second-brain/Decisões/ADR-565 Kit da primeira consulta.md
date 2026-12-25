---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-565: Kit da primeira consulta

## Contexto
O preparo (ADR do procedimento) cobre exames; a primeira consulta não tinha orientação geral.

## Decisão
- `first_visit_kits`: texto geral e, se quiser, por especialidade (o da especialidade substitui); tela **Kit da primeira consulta** (admin escreve).
- Aparece no portal para a próxima primeira consulta, no comprovante impresso (fora do texto congelado) e no WhatsApp (`GET /appointments/:id/kit`, envio registrado na ficha).

## Consequências
- Só para agendamentos do subtipo primeira consulta.
