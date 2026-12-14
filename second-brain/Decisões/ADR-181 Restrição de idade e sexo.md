---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, restricao, whatsapp]
---
# ADR-181: Restrição de idade e sexo

## Contexto
O bot marcava adulto no pediatra e homem na mamografia. A recepção desfazia depois, e o horário se perdia.

## Decisão
- **Regra** (administrador) por procedimento ou por profissional: idade mínima, máxima (anos completos na data do atendimento) e/ou sexo aceito (F/M), com o motivo. Uma ativa por procedimento ou profissional; só é desativada.
- **Sexo do paciente:** F/M em `patients_data.sex`, usado só nesta regra (fora da view cifrada). A equipe ou o LigaZap grava com `POST /api/v1/patients/sex` (`paciente` por CPF, telefone ou prontuário, e `sexo`).
- **Bot e portal:** fora da regra → 422 `RESTRICAO_PACIENTE`, sem detalhe clínico. Sem o dado (nascimento ou sexo) → 422 com `detalhes.faltando`, para o LigaZap perguntar ao paciente e gravar.
- **Equipe:** só marca com `restricao_dispensa` (justificativa), que fica nos avisos. Vale também para o encaixe.

## Consequências
- **Migration 167:** coluna `patients_data.sex` e tabela `booking_restrictions`, com RLS, política e gatilho.
- **API:** `GET /api/v1/booking-restrictions`; `POST /booking-restrictions` e `/:id/deactivate` (administrador); `POST /patients/sex` (equipe e agente).
- **Aba "Restrição de idade e sexo"** (prefixo `kz`).
- **e2e 98zzzzv.**
