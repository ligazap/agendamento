---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, exames, seguranca]
---
# ADR-169: Intervalo mínimo entre exames

## Contexto
Alguns exames não podem ficar próximos: contraste iodado e gadolínio, ou a repetição do mesmo exame em poucos dias. O sistema marcava sem avisar.

## Decisão
- **Regra** (administrador):
  - dois procedimentos, ou o mesmo (repetição);
  - intervalo mínimo em horas (1 a 8760);
  - modo avisar ou bloquear, e o motivo clínico.
  - Vale nos dois sentidos. Uma ativa por par; a desativação é final.
- **O que conta:** agendado, confirmado, em atendimento ou realizado. Na remarcação, o agendamento antigo não conta.
- **Bot e portal:** a busca não oferece os horários dentro de um intervalo de bloqueio, e a marcação dá 422 `INTERVALO_MINIMO`.
- **Equipe:**
  - a busca mostra os períodos a evitar;
  - no bloqueio, só marca com a dispensa justificada, que vai para o aviso e para a auditoria;
  - nas séries, o bloqueio vira aviso.

## Consequências
- **Migration 155:** `procedure_intervals`, com RLS, política e gatilho.
- **API:**
  - `GET /api/v1/procedure-intervals`;
  - `POST /procedure-intervals` e `/:id/deactivate` (administrador);
  - `intervalo_dispensa` em `POST /appointments`;
  - `resultados[].intervalos` na busca da equipe.
- **Aba "Intervalo entre exames"** (prefixo `ki`).
- **e2e 98zzzzj.**
