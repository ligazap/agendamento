---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, documento, verificacao, portal]
---
# ADR-183: Comprovante de agendamento

## Contexto
O paciente pedia comprovante do agendamento para a empresa (abono da saída) ou para o transporte da prefeitura. A recepção escrevia à mão, sem como conferir.

## Decisão
- **Um comprovante por agendamento** ativo (agendado ou confirmado, ainda por vir): texto congelado (hash e gatilho), código `CMP-AAAA-NNNNNN` e código de verificação. Emitir de novo devolve o mesmo; remarcar gera outro agendamento e outro comprovante.
- **Conferência pública em `/verificar`**, por uma função `appointment_receipt_lookup` SECURITY DEFINER: hospital, paciente abreviado, data e hora, protocolo e a situação ATUAL do agendamento (cancelado, remarcado ou não comparecimento invalidam o comprovante). Sem procedimento nem profissional (sigilo).
- **Equipe:** botão "Comprovante" no agendamento (impressão). **LigaZap:** `POST /appointments/:id/receipt` devolve o texto, o link de conferência e `mensagem_whatsapp`. **Portal:** link "Comprovante do agendamento" em cada agendamento ativo.

## Consequências
- **Migration 169:** `appointment_receipts` e `appointment_receipt_lookup`, com RLS, política, gatilho e sem acesso de anon/authenticated.
- **API:** `POST /api/v1/appointments/:id/receipt` (equipe e agente) e `GET /appointments/:id/receipt/print`; portal `/portal/comprovante/:id`.
- **e2e 98zzzzx.**
