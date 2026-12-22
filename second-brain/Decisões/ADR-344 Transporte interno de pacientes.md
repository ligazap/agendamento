---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, internacao, seguranca-do-paciente, logistica]
---
# ADR-344: Transporte interno de pacientes

## Contexto
O transporte de pacientes entre setores tem risco (paciente crítico) e atrasa exames e cirurgias. O transporte do ADR-144 é o externo (TFD, ambulância).

## Decisão
- **Pedido (equipe):** origem e destino diferentes, motivo, prioridade, risco e meio; risco médio exige acompanhante; alto, enfermeiro ou médico. Um aberto por paciente.
- **Etapas, uma vez cada:** saída (com o maqueiro), chegada (depois da saída) ou cancelamento (antes da chegada).
- **Meta de espera:** urgente 15 min, rotina 30 min. O painel mostra os abertos (atrasados primeiro) e, no dia, a espera média, o deslocamento e o percentual na meta.

## Consequências
- **Migration 228:** `internal_transports` (`so_completa`; acompanhante e sequência conferidos no banco).
- **API:** `GET/POST /api/v1/internal-transports`, `POST /:id/start`, `/:id/arrive`, `/:id/cancel`.
- **Aba "Transporte interno"** (Assistencial). e2e 98zzzzzzzzzzzzv.
