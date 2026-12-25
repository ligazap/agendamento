---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-572: Documentos do atendimento

## Contexto
O paciente chegava sem o pedido médico e só se descobria na sala.

## Decisão
- `procedure_required_docs` (admin): documentos por procedimento, obrigatório ou "se tiver".
- `GET/POST /appointments/:id/required-docs`: a recepção marca o entregue; responde o que falta e se está completo. Documento de outro procedimento → 422.
- Botão "Documentos" no guichê e conferência pelo protocolo.

## Consequências
- Não bloqueia o atendimento: é conferência.
