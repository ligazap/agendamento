---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, laudo, resultado]
---
# ADR-167: Consulta de resultado

## Contexto
O laudo liberado não gerava a consulta para mostrar o resultado. Com exame alterado, o paciente podia ficar sem retorno.

## Decisão
- **Regra** (administrador): exame (ou todos), consulta do resultado e prazo em dias (1 a 90). A do exame vale antes da geral; a desativação é final.
- **Pendência:**
  - aberta quando o laudo é liberado e há regra; prazo = data da liberação + dias;
  - traz o achado crítico do laudo.
- **Situação, lida da agenda:**
  - agendada: há consulta do procedimento da regra marcada depois da liberação;
  - realizada: essa consulta foi realizada;
  - pendente, atrasada (passou o prazo) ou dispensada.
  - Cancelada a consulta, a pendência volta.
- **Ações** (recepção e administrador):
  - agendar com um horário do procedimento da regra (outro → 422 `PROCEDIMENTO_DIFERENTE`);
  - dispensar com motivo (final).

## Consequências
- **Migration 153:** `result_consult_rules` e `result_consults`, com RLS, política e gatilho.
- **API:**
  - `GET /api/v1/result-consults`, `/:id` e `/rules`;
  - `POST /result-consults/rules` e `/rules/:id/deactivate` (administrador);
  - `POST /result-consults/:id/schedule` e `/:id/dismiss`.
- **Aba "Consulta de resultado"** (prefixo `kq`).
- **e2e 98zzzzh.**
