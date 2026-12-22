---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, infraestrutura, vigilancia-sanitaria]
---
# ADR-340: PMOC climatização

## Contexto
A Lei 13.589/2018 obriga o PMOC; a RE 9/2003 da Anvisa fixa os limites do ar interior (CO2 até 1.000 ppm, fungos até 750 UFC/m³). A manutenção de equipamentos (ADR antigo) cuida dos equipamentos médicos e da agenda, não da climatização.

## Decisão
- **Aparelhos (admin):** código único entre os ativos, local, tipo, capacidade e se servem área crítica; só desativados.
- **Serviços:** limpeza do filtro (30 dias na área crítica, 90 nas demais), preventiva e análise do ar (180 dias) e corretiva (com a descrição). A análise fora do limite é não conforme e exige a ação.
- **Painel:** cada rotina em dia, a vencer (7 dias), vencida ou nunca feita, e a última análise.

## Consequências
- **Migration 228:** `hvac_units` (`regra_so_desativa`), `hvac_services` (`so_insercao`; limites conferidos no banco).
- **API:** `GET/POST /api/v1/hvac`, `POST /:id/deactivate`, `POST /:id/services`.
- **Aba "PMOC (climatização)"** (Apoio). e2e 98zzzzzzzzzzzzr.
