---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, documentos, whatsapp, recepcao]
---
# ADR-171: Documentos exigidos

## Contexto
O paciente chegava sem o pedido médico ou sem os exames anteriores, e o atendimento atrasava ou era remarcado. A lista do que trazer não ia na mensagem.

## Decisão
- **Lista por procedimento** (administrador): nome, e se o documento é obrigatório ou recomendado. A desativação é final.
- **No agendamento:**
  - o campo `documentos`;
  - a linha "📄 Traga: … Se tiver: …" na mensagem do WhatsApp, que vai no evento para o LigaZap.
- **Conferência na chegada** (recepção e administrador):
  - marca os entregues e registra o que falta;
  - cada conferência é um registro novo, e vale a última;
  - documento que não é do procedimento → 422.
- **Painel do dia:** atendimentos completos, com falta de obrigatório ou ainda não conferidos.
- O pré-check-in (ADR-168) pergunta se o paciente tem os documentos.

## Consequências
- **Migration 157:** `procedure_documents` e `document_checks`, com RLS, política e gatilho.
- **API:**
  - `GET /api/v1/procedure-documents`;
  - `POST /procedure-documents` e `/:id/deactivate` (administrador);
  - `GET /document-checks?data=`;
  - `POST /appointments/:id/documents`.
- **Aba "Documentos exigidos"** (prefixo `kd`).
- **e2e 98zzzzl.**
