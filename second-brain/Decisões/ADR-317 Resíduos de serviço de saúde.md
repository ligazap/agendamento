---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, apoio, ambiental]
---
# ADR-317: Resíduos de serviço de saúde

## Contexto
O PGRSS pede a segregação e a pesagem dos resíduos por grupo e a destinação por empresa licenciada com o manifesto de transporte (MTR).

## Decisão
- **Pesagem (equipe):** setor, grupo (A infectante, B químico, D comum, E perfurocortante), peso e data não futura.
- **Coleta (admin):** empresa, MTR único (409 MTR_EXISTENTE), grupos, peso e data.
- **Painel do período:** kg por grupo (com o %) e por setor, coletas e o peso de A, B e E aguardando coleta.
- Tudo só inserção.

## Consequências
- **Migration 224:** `waste_weighings`, `waste_collections`.
- **API:** `GET /api/v1/waste`, `POST /api/v1/waste/weighings`, `POST /api/v1/waste/collections`.
- **Aba "Resíduos de saúde"** (Apoio). e2e 98zzzzzzzzzzzu.
