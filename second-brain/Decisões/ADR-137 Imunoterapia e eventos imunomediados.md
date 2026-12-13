---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, imunoterapia, irae, checkpoint]
---
# ADR-137: Imunoterapia e eventos adversos imunomediados (irAE)

## Contexto
Os inibidores de checkpoint (anti-PD-1, anti-PD-L1 e anti-CTLA-4) causam eventos imunomediados em qualquer órgão. A conduta depende do órgão e do grau: manter, suspender com corticoide, descontinuar de vez ou fazer reposição hormonal. Esses eventos precisam travar a próxima dose. O sistema registrava a toxicidade por ciclo, mas sem essa conduta nem o bloqueio.

## Decisão
- **Evento por órgão e grau CTCAE:** pele, colite, hepatite, pneumonite, tireoide, hipófise, adrenal, diabetes, nefrite, miocardite, neurológico, artrite e outro.
- **Conduta recomendada (ASCO 2021, simplificada):**
  - grau 1: manter (a miocardite já suspende);
  - endocrinopatias a partir do grau 2: reposição hormonal, suspendendo até estabilizar;
  - grau 4, miocardite a partir do grau 2, e pneumonite, nefrite, hepatite e neurológico a partir do grau 3: descontinuar de vez;
  - pele grau 2: manter com corticoide tópico;
  - demais graus 2 e 3: suspender e iniciar corticoide (prednisona 0,5 a 1 mg/kg no grau 2; metilprednisolona 1 a 2 mg/kg no grau 3 ou mais; pulso na miocardite).
- **Conduta diferente da recomendada:** exige motivo.
- **Resolução:** grau 0 ou 1 com a data, registrada uma vez.
- **Prescrição de QT com inibidor de checkpoint:**
  - descontinuada (mesmo resolvida) ou suspensa sem resolução: bloqueia (409 `IMUNOTERAPIA_SUSPENSA`);
  - reposição hormonal ou grau 1 em acompanhamento: avisa;
  - sem TSH, TGP, creatinina ou glicemia nos últimos 30 dias: avisa.

## Consequências
- **Migration 125:** `irae_events`. O gatilho só deixa registrar a resolução e invalidar, uma vez cada. RLS e política.
- **API:**
  - `GET /api/v1/irae`, `/irae/patient` e `/irae/:id`;
  - `POST /irae`, `/irae/:id/resolve` e `/irae/:id/invalidate`.
- `GET /records` traz `imunoterapia`.
- **Aba "Imunoterapia (irAE)"** (prefixo `ia`); tipo `imunoterapia` na linha do tempo; aviso no prontuário.
- **e2e 98zzzd.**
