---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, medicina-nuclear, ligazap]
---
# ADR-240: Amamentação no exame

## Contexto
Exames com radiofármaco (e alguns com contraste) pedem a interrupção da amamentação por algumas horas. A orientação dependia de alguém lembrar de perguntar.

## Decisão
- **Regra por exame (admin):** horas de interrupção (1 a 720) e orientação. Uma ativa por exame; só desativada.
- **Marcação:** para paciente que não é do sexo masculino no cadastro, de 12 a 55 anos (sem nascimento: vale), aviso e a pergunta pendente no agendamento.
- **Resposta (bot com posse, portal ou recepção), uma vez:** amamenta ou não. Quem amamenta recebe a orientação e a hora de retomada (fim do exame + horas), também na `mensagem_whatsapp`.
- **Check-in:** sem resposta → 422 `AMAMENTACAO_PENDENTE`.
- **Painel do dia:** as perguntas, sem resposta primeiro, com a retomada.

## Consequências
- **Migration 205:** `breastfeeding_rules`, `breastfeeding_checks` (gatilho: resposta uma vez).
- **API:** `GET/POST /api/v1/breastfeeding-rules`, `POST /:id/deactivate`, `GET /api/v1/breastfeeding-checks?data=`, `POST /api/v1/appointments/:id/breastfeeding`.
- **Aba "Amamentação no exame"** (Preparo e segurança).
- LigaZap: fazer a pergunta na confirmação (pendente).
- e2e 98zzzzzzzzv.
