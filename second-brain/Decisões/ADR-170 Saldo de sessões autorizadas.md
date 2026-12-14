---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, convenio, guia, faturamento]
---
# ADR-170: Saldo de sessões autorizadas

## Contexto
O convênio autoriza um número de sessões por guia (fisioterapia, quimioterapia, radioterapia). Sem controle, marcavam-se sessões além do autorizado, e a glosa vinha depois.

## Decisão
- **Guia** (recepção, faturamento, administrador):
  - paciente, procedimento, convênio (o do cadastro, se não informado), número, sessões (1 a 200) e validade;
  - o mesmo número para o mesmo procedimento → 409;
  - encerrada com motivo (final).
- **Consumo:**
  - cada agendamento pelo convênio usa a guia válida no dia com saldo (a que vence antes primeiro);
  - contam agendado, confirmado, em atendimento e realizado; cancelado, falta e remarcado devolvem;
  - as guias do paciente ficam travadas na marcação, para que duas marcações ao mesmo tempo não passem do saldo.
- **Com a guia:**
  - o agendamento sai autorizado, com o número da guia no financeiro;
  - aviso "sessão N de M", e "solicite a renovação" quando restam 2.
- **Sem saldo ou fora da validade** (o paciente tem guia do procedimento):
  - o bot não marca (422 `SESSOES_ESGOTADAS` ou `GUIA_VENCIDA`);
  - a equipe marca com o aviso de pedir nova autorização.
- **Painel:** guias com usadas, realizadas e restantes; filtro "esgotando ou vencendo".

## Consequências
- **Migration 156:** `session_authorizations`, com RLS, política e gatilho; e `appointments.session_authorization_id`.
- **API:**
  - `GET /api/v1/session-authorizations` e `/:id`;
  - `POST /session-authorizations` e `/:id/close`;
  - o campo `guia_sessoes` no agendamento.
- **Aba "Sessões autorizadas"** (prefixo `ks`).
- **e2e 98zzzzk.**
