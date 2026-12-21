---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, agenda, preparo]
---
# ADR-274: Jejum da criança

## Contexto
A hora-limite do jejum (ADR-225) vale para todos. A criança tolera menos o jejum: o exame em jejum precisa ser cedo, antes da hora-limite geral.

## Decisão
- **Configuração (admin):** idade máxima (abaixo de, 1 a 17 anos) e a hora-limite (06:00 a 14:00); uma ativa, só desativada.
- **Regra:** procedimento com preparo de jejum (horas > 0) e paciente com idade, na data do exame, abaixo da máxima (data de nascimento do cadastro). Sem nascimento a regra não vale.
- **Busca e marcação:** a busca não oferece o horário depois da hora-limite; a marcação recusa (422 JEJUM_CRIANCA_HORARIO); aviso na marcação para orientar o responsável.
- **Painel:** exames em jejum de crianças nos próximos 14 dias, os fora do horário em destaque.

## Consequências
- **Migration 213:** `pediatric_fasting_settings` (trava `regra_so_desativa`).
- **API:** `GET/POST /api/v1/pediatric-fasting-settings` (+`/:id/deactivate`), `GET /api/v1/pediatric-fasting`.
- **Aba "Jejum da criança"** (Preparo).
- e2e 98zzzzzzzzzzd.
