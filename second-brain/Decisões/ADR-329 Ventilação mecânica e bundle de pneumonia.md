---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, enfermagem, uti, ccih]
---
# ADR-329: Ventilação mecânica e bundle de pneumonia

## Contexto
A pneumonia associada à ventilação é a infecção mais frequente da UTI; o bundle diário reduz a incidência e os dias de ventilação.

## Decisão
- **Início (equipe):** paciente, via aérea (tubo orotraqueal ou traqueostomia) e a data; uma ventilação ativa por paciente (409).
- **Checagem diária:** cabeceira 30–45°, despertar da sedação, higiene oral, cuff de 20 a 30 cmH₂O e desmame avaliado. Não conforme exige a observação (o banco confere a conformidade).
- **Fim uma vez:** extubação, desmame da traqueostomia, transferência ou óbito; depois não recebe checagem.
- **Painel:** ventilados com os dias, a checagem de hoje e a conformidade em 30 dias.

## Consequências
- **Migration 226:** `ventilations` (`so_completa`, uma ativa por paciente), `vap_bundle_checks` (`so_insercao`).
- **API:** `GET/POST /api/v1/ventilations`, `POST /:id/checks`, `POST /:id/end`.
- **Aba "Ventilação mecânica"** (Assistencial). e2e 98zzzzzzzzzzzzg.
