---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-583: Pendências de amanhã

## Contexto
Problemas de cadastro, guia e débito só apareciam com o paciente no balcão.

## Decisão
- `GET /appointments-pending-issues?dia=&profissional_id=` (equipe; padrão: amanhã): agendados e confirmados com não confirmado, cadastro incompleto, carteirinha vencida, guia pendente ou negada, documento obrigatório não entregue (ADR-572), débito e falta de WhatsApp.
- Só os que têm pendência, com o total por tipo.

## Consequências
- Somente leitura.
