---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, qualidade]
---
# ADR-271: Repetição de imagem

## Contexto
A imagem repetida (rejeitada) expõe o paciente a mais radiação e ocupa o equipamento. O serviço não media a taxa de repetição por equipamento nem por técnico, indicador exigido nos programas de qualidade da radiologia.

## Decisão
- **Registro (técnico), no exame em atendimento ou realizado:** motivo (posicionamento, movimento, exposição, artefato, equipamento, outro com a observação), imagens repetidas (1 a 20) e o técnico; só inserção.
- **Meta (admin):** taxa máxima de exames com repetição (1 a 30%); uma ativa, só desativada.
- **Painel do período (7 a 180 dias):** por equipamento, os exames, os com repetição, as imagens e a taxa (acima da meta em destaque); por técnico e por motivo.

## Consequências
- **Migration 212:** `retake_settings` e `image_retakes`.
- **API:** `GET/POST /api/v1/retake-settings` (+`/:id/deactivate`), `POST /api/v1/appointments/:id/retakes`, `GET /api/v1/image-retakes?dias=`.
- **Aba "Repetição de imagem"** (SADT).
- e2e 98zzzzzzzzzza.
