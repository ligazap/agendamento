---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, apoio, vigilancia-sanitaria]
---
# ADR-321: Potabilidade da água

## Contexto
Os reservatórios do hospital precisam de limpeza semestral e análise mensal da água para garantir a potabilidade.

## Decisão
- **Cadastro (admin):** reservatório (nome único entre os ativos, capacidade); só desativado.
- **Limpeza (equipe):** data e empresa; a cada 182 dias.
- **Análise (equipe):** cloro residual livre (0,2 a 2 mg/L) e coliformes (ausentes), a cada 31 dias; fora do padrão exige a observação (o banco confere).
- **Situação:** em dia, vencida ou fora do padrão, por reservatório.

## Consequências
- **Migration 224:** `water_reservoirs` (`regra_so_desativa`), `reservoir_events` (`so_insercao`).
- **API:** `GET/POST /api/v1/water-reservoirs` (+`/:id/cleanings`, `/:id/analyses`, `/:id/deactivate`).
- **Aba "Potabilidade da água"** (Apoio). e2e 98zzzzzzzzzzzy.
