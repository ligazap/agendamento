---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-542: Linha do tempo na ficha

## Contexto
O que aconteceu com o paciente estava espalhado em várias telas.

## Decisão
- Aba **Linha do tempo**: agendamentos, documentos emitidos, anexos, alertas, conferências de elegibilidade e alterações do cadastro (auditoria), do mais novo ao mais antigo (`GET /patients/:id/linha-do-tempo`), incluindo os cadastros unificados.

## Consequências
- Visão única do paciente na ficha.
