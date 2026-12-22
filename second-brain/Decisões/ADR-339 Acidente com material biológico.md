---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, pessoas, nr-32, ccih]
---
# ADR-339: Acidente com material biológico

## Contexto
O acidente com material biológico exige decisão rápida da profilaxia (PEP, idealmente em 2 h e no máximo 72 h), CAT, notificação e acompanhamento sorológico por 6 meses.

## Decisão
- **Registro (equipe):** colaborador, horário, exposição, material, descrição, paciente-fonte e as sorologias da fonte, e a CAT.
- **Cálculo:** há risco quando a exposição não é em pele íntegra e o material é sangue ou fluido com sangue; a PEP é recomendada com risco e HIV da fonte positivo ou desconhecido. Avisos: PEP, hepatite B, CAT e SINAN.
- **PEP uma vez:** iniciada (até 72 h; após 2 h com aviso) ou recusada; sem risco → 422.
- **Acompanhamento** de 6 semanas, 3 meses e 6 meses, cada um uma vez, a partir de 7 dias antes da data; soroconversão exige a observação.

## Consequências
- **Migration 227:** `biological_exposures` (`so_completa`; risco e janela conferidos no banco), `exposure_followups` (`so_insercao`).
- **API:** `GET/POST /api/v1/biological-exposures`, `POST /:id/pep`, `POST /:id/followups`.
- **Aba "Acidente com material biológico"** (Apoio). e2e 98zzzzzzzzzzzzq.
