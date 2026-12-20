---
tipo: decisao
status: aceita
data: 2026-12-19
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, jejum]
---
# ADR-232: Diabético no jejum

## Contexto
O paciente diabético que usa insulina ou hipoglicemiante corre risco de hipoglicemia num jejum longo. A [[ADR-225 Hora-limite do jejum]] limita o início por preparo, para todos; o diabético precisa de um limite mais cedo.

## Decisão
- **Quem é diabético:** problema ativo na lista de problemas do prontuário com CID-10 E10 a E14.
- **Regra:** exame cujo preparo pede jejum começa até a hora-limite da configuração ativa (06:00 a 14:00, ex.: 09:00). Sem configuração ativa, a regra não vale.
- **Busca:** não oferece horário depois da hora (filtro único da [[ADR-217 Busca sem conflito de precaução]]).
- **Marcação:** depois da hora → 422 `DIABETICO_JEJUM_TARDE`, em todos os canais. No horário: aviso para orientar a medicação com o médico e um lanche depois do exame.
- **Configuração:** o admin cria; muda criando outra (a anterior só é desativada, gatilho `regra_so_desativa`).
- **Painel do dia:** diabéticos com exame em jejum e a situação (no horário ou depois do limite).

## Consequências
- **Migration 203:** `diabetic_fasting_settings` e um índice parcial dos problemas de diabetes ativos.
- **API:** `GET /api/v1/diabetic-fasting?data=`, `POST /api/v1/diabetic-fasting-settings`, `POST /:id/deactivate`.
- **Aba "Diabético no jejum"** (Regras da agenda).
- e2e 98zzzzzzzzn.
