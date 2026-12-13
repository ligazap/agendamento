---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, quimioterapia, toxicidade, ctcae, prontuario]
---
# ADR-121: Avaliação de toxicidade antes de cada ciclo

## Contexto
A prescrição de QT já alertava sobre neutrófilos e plaquetas baixos, mas nada registrava a avaliação do médico antes do ciclo: o grau dos eventos adversos, o ECOG e a decisão de liberar, reduzir, adiar ou suspender. Sem esse registro, um ciclo podia ser prescrito sem ninguém olhar a toxicidade do anterior, e não havia como medir adiamentos e reduções.

## Decisão
- **Avaliação pelo médico** antes do ciclo, ligada ao atendimento de infusão (com protocolo, agendado ou confirmado):
  - ECOG (0 a 4);
  - eventos graduados pela CTCAE v5 (0 a 4): neutropenia, plaquetopenia, anemia, neutropenia febril (grau 3 ou 4), neuropatia, mucosite, náusea, vômito, diarreia, fadiga, hepato, nefro e cardiotoxicidade, síndrome mão-pé, rash e "outro" com descrição.
- **Hemograma graduado sozinho** (o informado, senão o liberado nos últimos 7 dias):
  - neutrófilos < 2.000 / 1.500 / 1.000 / 500 → G1 a G4;
  - plaquetas < 150 / 75 / 50 / 25 mil → G1 a G4;
  - hemoglobina < 12 / 10 / 8 g/dL → G1 a G3;
  - vale o maior grau entre o clínico e o do exame.
- **Conduta:** liberar; reduzir a dose (10 a 50%); adiar (1 a 28 dias); suspender o tratamento (com justificativa). Liberar com grau ≥ 3, neutrófilos < 1.500 ou plaquetas < 100 mil exige justificativa.
- **Trava na prescrição de QT:**
  - a partir do 2º ciclo, a prescrição exige a avaliação vigente do atendimento;
  - adiar ou suspender impede a prescrição;
  - reduzir exige a redução aplicada em ao menos uma droga;
  - a avaliação vira um alerta da prescrição;
  - no 1º ciclo a avaliação é opcional.
- **Imutável:** uma nova avaliação substitui a vigente do atendimento; adiar ou suspender com prescrição ativa pede suspender a prescrição antes.
- **Painel:** infusões dos próximos dias (2º ciclo em diante) sem avaliação; avaliações de 30 dias; % adiadas ou reduzidas; eventos grau ≥ 3.
- Registram: recepção, farmácia e admin (com o médico informado); a equipe consulta.

## Consequências
- **Migration 109:** `chemo_toxicity_assessments`.
  - Uma vigente por atendimento; CHECKs da conduta (redução, dias, justificativa) e da substituição.
  - O gatilho só deixa passar de vigente a substituída, uma vez.
  - RLS e política.
- **API:** `GET /api/v1/toxicity?dias=`, `/toxicity/patient`, `/toxicity/:id`; `POST /toxicity`. A prescrição de QT ganhou os erros `TOXICIDADE_NAO_AVALIADA`, `TOXICIDADE_IMPEDE` e `REDUCAO_NAO_APLICADA`. `GET /records` traz `toxicidade`.
- **Aba "Toxicidade"** (prefixo `tx`); tipo `toxicidade` na linha do tempo; alerta no resumo do prontuário com grau ≥ 3, adiamento ou suspensão.
- **e2e 98zzn** (numa função fora de `main`, que passou do limite de análise do TypeScript):
  - trava do 2º ciclo e 1º ciclo livre;
  - permissões e validações;
  - graduação do hemograma;
  - redução aplicada e alerta;
  - adiamento com substituição e trava;
  - liberação justificada;
  - painel, histórico, prontuário e linha do tempo;
  - gatilho, auditoria e RLS.
- **Pendências:**
  - reagendar a infusão adiada pela própria avaliação;
  - aviso ao paciente pelo LigaZap;
  - revisar os limiares com a oncologia.
