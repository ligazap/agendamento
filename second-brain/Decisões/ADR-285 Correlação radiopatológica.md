---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, laudos, qualidade, mama]
---
# ADR-285: Correlação radiopatológica

## Contexto
Na auditoria da mamografia, cada BI-RADS 4 e 5 precisa ser acompanhado até o resultado da biópsia. Essa correlação gera o valor preditivo positivo do radiologista e revela as discordâncias que pedem nova conduta.

## Decisão
- **Caso:** aberto a partir do laudo liberado, com BI-RADS 4 ou 5 (laudo em andamento → 422 LAUDO_NAO_LIBERADO). Um caso por exame; só inserção.
- **Resultado da biópsia:** maligno, alto risco, benigno ou insuficiente; um por caso; só inserção.
  - A data vai do exame (ou da abertura do caso) até hoje.
  - A concordância é calculada: insuficiente, ou BI-RADS 5 com resultado benigno, é discordante e exige a conduta (422 CONDUTA_OBRIGATORIA).
- **Painel do período:**
  - por radiologista: os casos, os resultados e o VPP (malignos e alto risco sobre os com resultado);
  - os discordantes;
  - os casos sem resultado além do prazo.

## Consequências
- **Migration 216:** `radpath_cases` e `radpath_results` (trava `so_insercao`).
- **API:** `POST /api/v1/appointments/:id/radpath`, `POST /api/v1/radpath-cases/:id/result`, `GET /api/v1/radpath?dias=&prazo=`.
- **Aba "Correlação radiopatológica"** (SADT). e2e 98zzzzzzzzzzp.
