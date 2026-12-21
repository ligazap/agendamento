---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, contraste, estoque, rastreabilidade]
---
# ADR-287: Lote do contraste

## Contexto
O fabricante ou a vigilância sanitária podem recolher um lote de contraste. A baixa no exame realizado já guarda o lote (FEFO, estoque por lote); faltava usar esse registro para encontrar e contatar os pacientes expostos.

## Decisão
- **Uso por lote:** os lotes de contraste com o saldo e os exames do período (pela baixa do exame realizado).
- **Pacientes de um lote:** os exames que receberam o lote, com a quantidade.
- **Recolhimento (farmácia ou admin):** motivo; um por lote; só inserção. O saldo restante é descartado (movimento de descarte), e os expostos ficam listados.
- **Contato do exposto:** sem reação, reação leve, reação grave (com observação) ou não localizado. Um por paciente; exame que não recebeu o lote → 422 NAO_EXPOSTO.

## Consequências
- **Migration 216:** `contrast_lot_recalls` e `contrast_lot_recall_contacts` (trava `so_insercao`).
- **API:** `GET /api/v1/contrast-lots?dias=`, `GET /api/v1/contrast-lots/:id/exams`, `POST /api/v1/contrast-lots/:id/recall`, `POST /api/v1/contrast-lot-recalls/:id/contacts`.
- **Aba "Lote do contraste"** (SADT). e2e 98zzzzzzzzzzq.
