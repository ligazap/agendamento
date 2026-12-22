---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, contraste, tc]
---
# ADR-307: Aquecedor de contraste

## Contexto
O contraste iodado aquecido a 37 °C reduz a viscosidade e o extravasamento, mas a estufa precisa de controle de temperatura e o frasco tem prazo máximo aquecido (fabricante).

## Decisão
- **Estufa (admin):** nome e prazo do frasco aquecido (1 a 90 dias, padrão 30). Só desativada, e só vazia (422 FRASCOS_NA_ESTUFA).
- **Leitura diária (equipe):** 35 a 40 °C; fora exige a conduta (o banco confere). Só inserção.
- **Frascos:**
  - entrada: produto, lote e quantidade;
  - retirada uma vez só: uso, descarte pelo prazo ou outro descarte (trava `frasco_so_retira`).
  - Passado o prazo, o frasco não sai para uso (422 PRAZO_VENCIDO).
- **Painel:** estufas com a situação da leitura do dia e os frascos com dias e vencimento.

## Consequências
- **Migration 221:** `contrast_warmers`, `contrast_warmer_readings`, `contrast_warmer_bottles`.
- **API:**
  - `GET/POST /api/v1/contrast-warmers` (+`/:id/deactivate`, `/:id/readings`, `/:id/bottles`);
  - `POST /api/v1/contrast-warmer-bottles/:id/remove`.
- **Aba "Aquecedor de contraste"** (SADT). e2e 98zzzzzzzzzzzk.
