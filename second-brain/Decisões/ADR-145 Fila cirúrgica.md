---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, cirurgia, fila, pre-operatorio]
---
# ADR-145: Fila cirúrgica

## Contexto
O mapa cirúrgico agenda a cirurgia quando já há data. Antes disso, a indicação ficava em planilhas: sem prioridade clínica, sem prazo e sem controle das pendências pré-operatórias. Na oncologia, o atraso da cirurgia piora o prognóstico, e a Lei 12.732 (60 dias) já é acompanhada pela navegação do paciente.

## Decisão
- **Item da fila:** paciente, cirurgia, cirurgião (opcional), CID, lateralidade e data da indicação.
  - Prioridade: urgência, oncológica, prioritária ou eletiva.
  - O prazo-alvo padrão é de 7, 30, 60 ou 180 dias, conforme a prioridade, e pode ser outro.
  - Há um item ativo por paciente e cirurgia.
- **Pendências pré-operatórias:**
  - exames;
  - risco cirúrgico;
  - autorização do convênio, com o número;
  - consentimento.
  - Só agenda com as quatro resolvidas (409 `PENDENCIAS_PREOP`).
- **Agendamento pela fila:**
  - o horário precisa ser do mesmo procedimento e, se houver cirurgião indicado, dele;
  - passa pelo núcleo da agenda (sala, RPA, equipe, leito pós-operatório, estoque, convênio).
- **Situação:** derivada do agendamento atual, seguindo a cadeia de remarcações.
  - Pode ser aguardando, agendada, realizada ou "a reagendar" (o agendamento foi cancelado ou teve falta).
  - Alertas: prazo vencido, ou agendada depois do prazo.
- **Ordem da fila:**
  - primeiro quem espera agendamento;
  - depois a prioridade;
  - por fim, os dias até o prazo.
- **Reclassificar e retirar:** exigem motivo. Não se retira um item com cirurgia agendada.

## Consequências
- **Migration 133:** `surgical_queue`, com gatilho que só deixa mudar prioridade, prazo, cirurgião, pendências, situação e retirada. RLS e política.
- **API:**
  - `GET /api/v1/surgical-queue`, `/surgical-queue/patient` e `/surgical-queue/:id`;
  - `POST /surgical-queue`, `/:id/checklist`, `/:id/priority`, `/:id/schedule` e `/:id/remove`.
- **Aba "Fila cirúrgica"** (prefixo `fq`).
- **e2e 98zzzl.**
