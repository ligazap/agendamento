---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, nausea, antiemetico, prescricao]
---
# ADR-135: Risco emetogênico do protocolo e esquema antiemético

## Contexto
Náusea e vômito estão entre os efeitos mais temidos da quimioterapia, e a profilaxia certa previne a maior parte. A MASCC/ESMO define o esquema pelo risco emetogênico do protocolo. Antes, o antiemético só aparecia no plano de dor.

## Decisão
- **Risco do protocolo:** a farmácia define o risco emetogênico de cada protocolo terapêutico (coluna nova `emetogenic_risk`): alto, moderado, baixo ou mínimo.
- **Esquema por paciente e protocolo:** antagonista NK1, antagonista 5-HT3, dexametasona (dias), olanzapina, outro agente (metoclopramida, proclorperazina) e o resgate.
- **Comparação com a MASCC/ESMO 2023:**
  - alto: NK1 + 5-HT3 + dexametasona + olanzapina;
  - moderado: 5-HT3 + dexametasona, com NK1 quando o protocolo tem carboplatina;
  - baixo: um agente, sem NK1;
  - mínimo: nenhuma profilaxia de rotina.
- **Fora da diretriz:** 422 `JUSTIFICATIVA_OBRIGATORIA` com os desvios. Com justificativa, o esquema é gravado como "fora da diretriz".
- **Na prescrição de QT:**
  - protocolo de risco alto ou moderado sem esquema nos últimos 180 dias gera alerta;
  - o esquema registrado aparece.
- **Esquema imutável:** invalidado com motivo.

## Consequências
- **Migration 123:** coluna `therapy_protocols.emetogenic_risk` e a tabela `antiemetic_plans`. O gatilho só deixa invalidar, uma vez. RLS e política.
- **API:** `GET /api/v1/antiemetics` (com os protocolos), `/antiemetics/patient` e `/antiemetics/:id`; `PUT /antiemetics/protocols/:id/risk`; `POST /antiemetics` e `/antiemetics/:id/invalidate`.
- **Aba "Antiemético"** (prefixo `ae`) com a lista de protocolos; tipo `antiemetico` na linha do tempo.
- **Produção:** o risco começa indefinido em todos os protocolos. A farmácia preenche, e só então a prescrição passa a avisar.
- **e2e 98zzzb.**
