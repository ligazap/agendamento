---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-553: Comunicações na ficha

## Contexto
Para saber se o paciente recebeu o lembrete era preciso olhar o LigaZap.

## Decisão
- Aba **Comunicações** na ficha (`GET /patients/:id/comunicacoes`): mensagens automáticas (com a situação na fila: na fila, enviada, falhou), as não enviadas por preferência, as manuais (carteirinha, aniversário) e as respostas do paciente, incluindo cadastros unificados.
- `webhook_outbox` ganha `patient_id`, preenchido pelo gatilho a partir do payload.

## Consequências
- A recepção responde "mandamos?" sem sair da ficha.
