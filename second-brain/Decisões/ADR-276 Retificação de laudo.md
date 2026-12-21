---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, laudos, qualidade]
---
# ADR-276: Retificação de laudo

## Contexto
O laudo liberado às vezes precisa de correção (lado trocado, medida, achado omitido). Sem registro, a correção sumia no RIS. Também não havia como avisar o médico solicitante nem medir a taxa de retificação por radiologista.

## Decisão
- **Retificar (equipe), só o laudo liberado ou entregue:** categoria (lateralidade, medida, achado omitido, achado incorreto, digitação, dados do paciente, outro), o que mudou (o texto do laudo fica no RIS/PACS) e o médico que retifica.
- **Muda a conduta (significativa):** exige registrar a quem foi comunicada.
- **Só inserção:** o laudo original não muda. Em laudo → 422 LAUDO_NAO_LIBERADO.
- **Fila de laudos:** mostra o número de retificações de cada laudo.
- **Painel do período:** por radiologista (liberados, retificados, significativas, taxa), por categoria e a lista das retificações.

## Consequências
- **Migration 214:** `report_amendments` (trava `so_insercao`).
- **API:** `POST/GET /api/v1/reports/:id/amendments`, `GET /api/v1/report-amendments?dias=`.
- **Aba "Retificação de laudo"** (SADT).
- e2e 98zzzzzzzzzzf.
