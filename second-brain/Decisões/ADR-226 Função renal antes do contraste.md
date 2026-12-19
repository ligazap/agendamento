---
tipo: decisao
status: aceita
data: 2026-12-19
projeto: "[[LigaSystem]]"
tags: [adr, agenda, laboratorio, imagem]
---
# ADR-226: Função renal antes do contraste

## Contexto
Exames com contraste iodado ou gadolínio pedem a função renal recente. Sem checagem, o paciente chegava sem creatinina ou com a filtração baixa e o exame era suspenso na hora.

## Decisão
- **Regra padrão escolhida pelo Rauan (a equipe clínica valida):** filtração estimada de pelo menos 30 mL/min/1,73 m², com creatinina liberada até 30 dias antes do exame. O admin cria a configuração com esses números (ou outros) na aba; uma ativa por hospital, só desativada. Sem configuração ativa, a regra não vale.
- **Filtração:** CKD-EPI 2021 (sem raça), com a última creatinina liberada no Laboratório (analito CREAT), a idade na data do exame e o sexo do cadastro; sem sexo, vale o menor dos dois cálculos.
- **Na marcação (procedimento cujo preparo usa contraste):** apto, ou **marcado com pendência** (sem creatinina no prazo, filtração abaixo do corte ou sem data de nascimento), com aviso na resposta. O bot e o portal não marcam com a filtração abaixo do corte (`CONTRASTE_TFG_BAIXA`).
- **Check-in:** a checagem pendente é refeita; continuando pendente, o check-in é recusado (`CONTRASTE_PENDENTE`) até a creatinina válida ou a **liberação médica** (admin registra o médico e o motivo; definitiva).

## Consequências
- **Migration 201:** `contrast_renal_settings` (guarda: só desativada) e `contrast_renal_checks` (guarda: só a situação muda; a liberação é definitiva).
- **API:** `GET/POST /api/v1/contrast-renal-settings`, `POST /contrast-renal-settings/{id}/deactivate`, `GET /contrast-renal-checks?situacao=`, `POST /contrast-renal-checks/{id}/recheck` e `/release`.
- **Aba "Função renal e contraste"** (Regras da agenda). Auditoria `contrast_renal_setting` e `contrast_renal_check`.
- Pendente para depois: avisar o paciente pelo LigaZap para colher a creatinina.
- e2e 98zzzzzzzzh.
