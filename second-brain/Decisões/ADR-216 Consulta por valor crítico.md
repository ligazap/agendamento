---
tipo: decisao
status: aceita
data: 2026-12-15
projeto: "[[LigaSystem]]"
tags: [adr, agenda, laboratorio, whatsapp]
---
# ADR-216: Consulta por valor crítico

## Contexto
O laboratório comunicava o valor crítico ao médico (com leitura de volta), mas a consulta de seguimento dependia de alguém lembrar de marcar.

## Decisão
- **Configuração** do hospital (só admin; uma ativa; só desativada): o procedimento de consulta e o prazo (24 a 168 horas, padrão 72).
- **Abertura:** ao registrar a comunicação do valor crítico, abre a pendência da consulta (uma por resultado) e o paciente recebe `lab.critical_followup` com uma mensagem neutra: sem o exame, o valor ou o sinal.
- **Marcação** pela recepção no painel (o horário tem de ser do procedimento configurado: `PROCEDIMENTO_DIFERENTE`); a consulta marcada por outro caminho depois da comunicação é reconhecida; ou dispensa com o motivo.

## Consequências
- **Migration 199:** `critical_followup_settings` e `critical_result_followups` (guardas: configuração só desativada; pendência encerrada não muda).
- **API:** `GET/POST /api/v1/critical-followup-settings`, `POST /critical-followup-settings/{id}/deactivate`, `GET /critical-followups?situacao=`, `POST /critical-followups/{id}/schedule` e `/dismiss`. `POST /lab/results/{id}/communicate` devolve `consulta_valor_critico`.
- **Aba "Consulta por valor crítico"**. Auditoria `critical_followup_setting` e `critical_followup`.
