---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, medicina-nuclear, radioprotecao]
---
# ADR-313: Alta radiológica

## Contexto
Depois da terapia com radionuclídeo, o paciente só é liberado quando a taxa de dose a 1 metro está abaixo do limite do serviço, com as orientações de radioproteção entregues.

## Decisão
- **Limite (admin):** por radionuclídeo (I-131, Lu-177, Ra-223, Y-90, outro). Um ativo; o novo substitui o anterior.
- **Medição (equipe):** taxa a 1 m.
  - Até o limite: alta liberada, com as orientações entregues (422 ORIENTACOES_PENDENTES).
  - Acima: retido, com o alerta para medir de novo.
  - Sem limite definido: 422 SEM_LIMITE.
  - O banco guarda o limite usado e confere a liberação. Só inserção.
- **Painel:** limites, medições do dia e pacientes aguardando liberação.

## Consequências
- **Migration 223:** `discharge_limits` (trava `regra_so_desativa`), `radiological_discharges` (trava `so_insercao`).
- **API:**
  - `GET/POST /api/v1/radiological-discharges`;
  - `POST /api/v1/discharge-limits`.
- **Aba "Alta radiológica"** (SADT). e2e 98zzzzzzzzzzzq.
