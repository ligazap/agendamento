---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, radioprotecao, regulatorio]
---
# ADR-315: Autorizações CNEN

## Contexto
O serviço de medicina nuclear opera com autorização da CNEN e um supervisor de proteção radiológica registrado, além do registro da instalação e da licença sanitária, todos com validade.

## Decisão
- **Cadastro (admin):** tipo, número, titular, emissão (não futura) e validade. Um ativo por tipo e número.
- **Renovação:** o novo documento, com validade além da atual (422 VALIDADE_ANTERIOR), substitui o anterior (desativado), com o vínculo. Documento já substituído → 422 DOCUMENTO_INATIVO.
- **Situação:** em dia, a vencer (90 dias) ou vencida.
- **Obrigatórios:** a autorização de operação e o supervisor; vencido ou ausente aparece como faltando.

## Consequências
- **Migration 223:** `cnen_licenses` (trava `regra_so_desativa`).
- **API:**
  - `GET/POST /api/v1/cnen-licenses` (+`/:id/renew`, `/:id/deactivate`).
- **Aba "Autorizações CNEN"** (SADT). e2e 98zzzzzzzzzzzs.
