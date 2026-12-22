---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, radioprotecao, qualidade]
---
# ADR-314: Simulado de emergência radiológica

## Contexto
O plano de emergência radiológica precisa de simulados periódicos, com os achados e as ações corretivas acompanhadas até a conclusão.

## Decisão
- **Simulado (admin):** cenário, data não futura, participantes, coordenador e achados, com as ações corretivas (descrição, responsável, prazo). Só inserção.
- **Ação corretiva:**
  - incluída pelo admin depois do simulado;
  - concluída pela equipe, uma vez só (409 ACAO_CONCLUIDA; trava `acao_so_conclui`);
  - vencida se aberta depois do prazo.
- **Situação:** um simulado a cada 365 dias; sem ele, vencido.

## Consequências
- **Migration 223:** `emergency_drills` (trava `so_insercao`), `drill_actions`.
- **API:**
  - `GET/POST /api/v1/emergency-drills` (+`/:id/actions`);
  - `POST /api/v1/drill-actions/:id/done`.
- **Aba "Simulado de emergência"** (SADT). e2e 98zzzzzzzzzzzr.
