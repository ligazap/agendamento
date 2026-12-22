---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, infraestrutura, vigilancia-sanitaria, ccih]
---
# ADR-341: Controle de pragas

## Contexto
A RDC 622/2022 exige o controle de pragas por empresa licenciada; o hospital precisa do certificado vigente e de registrar o que a equipe vê.

## Decisão
- **Serviço da empresa (admin):** empresa, licença sanitária, data, áreas, produtos e validade do certificado (até 180 dias).
- **Avistamento (equipe):** área, praga e horário; barata, roedor ou escorpião em área crítica alerta. Resolvido uma vez, com a ação.
- **Painel:** certificado vigente, a vencer (15 dias) ou vencido; avistamentos abertos e a contagem por praga em 90 dias.

## Consequências
- **Migration 228:** `pest_services` (`so_insercao`), `pest_sightings` (`so_completa`).
- **API:** `GET /api/v1/pest-control`, `POST /services`, `POST /sightings`, `POST /sightings/:id/resolve`.
- **Aba "Controle de pragas"** (Apoio). e2e 98zzzzzzzzzzzzs.
