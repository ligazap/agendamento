---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, neutropenia-febril, g-csf, prescricao]
---
# ADR-131: Profilaxia primária com G-CSF

## Contexto
A neutropenia febril adia ciclos, reduz a dose e mata. As diretrizes (ASCO, EORTC, NCCN) indicam o G-CSF primário quando o esquema tem risco de neutropenia febril > 20%, ou de 10 a 20% com fatores do paciente. O protocolo terapêutico não guardava esse risco, e a decisão não ficava registrada.

## Decisão
- **Risco do protocolo:** a farmácia define, em cada protocolo terapêutico (coluna nova `fn_risk`), o risco de neutropenia febril: alto (> 20%), intermediário (10 a 20%) ou baixo (< 10%). Pode ficar indefinido.
- **Avaliação por paciente e protocolo:**
  - **Fatores do paciente:** neutropenia febril prévia, doença avançada, infiltração da medula, ECOG ≥ 2, cirurgia ou ferida recente, comorbidade, QT ou RT prévia extensa, HIV e desnutrição. A idade ≥ 65 entra sozinha, pela data de nascimento.
  - **Indicação:** risco alto, ou intermediário com pelo menos um fator.
  - **Sem risco definido no protocolo:** 422 `PROTOCOLO_SEM_RISCO`.
- **Decisão**, registrada uma vez: prescrito (filgrastim 5 mcg/kg/dia ou pegfilgrastim 6 mg no D+1) ou não prescrito, com motivo.
- **Na prescrição de QT:**
  - protocolo de risco alto ou intermediário sem avaliação nos últimos 180 dias;
  - indicação sem decisão;
  - profilaxia prescrita (informativo).
- **Avaliação imutável:** invalidada com motivo.
- **Quem faz o quê:** a farmácia e o admin definem o risco do protocolo; a recepção e o admin avaliam e registram a decisão.

## Consequências
- **Migration 119:** coluna `therapy_protocols.fn_risk` e a tabela `gcsf_assessments`. O gatilho só deixa registrar a decisão e invalidar, uma vez cada. RLS e política.
- **API:**
  - `GET /api/v1/gcsf` (com os protocolos e o risco), `/gcsf/patient` e `/gcsf/:id`;
  - `PUT /gcsf/protocols/:id/risk`;
  - `POST /gcsf`, `/gcsf/:id/decision` e `/gcsf/:id/invalidate`.
- `GET /records` traz `gcsf`.
- **Aba "G-CSF"** (prefixo `gf`) com a lista de protocolos; tipo `gcsf` na linha do tempo; aviso no resumo do prontuário.
- **Produção:** o risco dos protocolos começa indefinido. A farmácia preenche, e só então a prescrição passa a avisar.
- **e2e 98zzx.**
