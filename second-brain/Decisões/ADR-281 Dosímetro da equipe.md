---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, radiacao, seguranca]
---
# ADR-281: Dosímetro da equipe

## Contexto
Os trabalhadores expostos usam dosímetro individual com leitura mensal. O serviço precisa guardar as leituras, somar o ano e agir no nível de investigação e no limite anual.

## Decisão
- **Configuração (admin):** limite anual (1 a 50 mSv) e nível de investigação mensal (0,1 a 10 mSv); uma ativa, só desativada.
- **Leitura mensal (admin):** trabalhador, função, mês e dose; uma por trabalhador e mês, o nome sem diferença de caixa (409 LEITURA_EXISTENTE); mês futuro → 422 MES_FUTURO; só inserção.
- **Alerta na gravação:** leitura acima da investigação e soma do ano acima do limite.
- **Painel do ano:** por trabalhador a soma, o percentual do limite e os meses acima da investigação. Só o admin vê (dado de saúde do trabalhador).

## Consequências
- **Migration 215:** `dosimetry_settings` e `dosimeter_readings`.
- **API:** `GET/POST /api/v1/dosimetry-settings` (+`/:id/deactivate`), `POST /api/v1/dosimeter-readings`, `GET /api/v1/dosimeter-readings?ano=`.
- **Aba "Dosímetro da equipe"** (SADT). e2e 98zzzzzzzzzzl.
