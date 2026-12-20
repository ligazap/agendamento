---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, laudos, seguimento]
---
# ADR-261: Achado incidental

## Contexto
Achados incidentais (nódulo pulmonar, cisto renal) saíam no laudo com a recomendação de seguimento, mas ninguém acompanhava se o exame de controle era marcado.

## Decisão
- **Registro (equipe), no exame realizado:** achado, recomendação, procedimento do seguimento (opcional), prazo em meses e radiologista. Também pelo protocolo do exame.
- **Fechamento, uma vez:** marcado (agendamento ativo do mesmo paciente, depois do achado) ou dispensado (motivo). Ao marcar o procedimento recomendado, o seguimento fecha sozinho, com aviso.
- **Lista:** abertos, vencidos (prazo passado sem fechamento) e todos.
- **Trava no banco:** só o fechamento muda, uma vez.

## Consequências
- **Migration 210:** `incidental_findings` e a função `achado_so_fecha`.
- **API:** `POST /api/v1/appointments/:id/incidental-findings`, `POST /api/v1/incidental-findings` (pelo protocolo), `POST /api/v1/incidental-findings/:id/close`, `GET /api/v1/incidental-findings?situacao=`.
- **Aba "Achado incidental"** (SADT).
- e2e 98zzzzzzzzzq.
