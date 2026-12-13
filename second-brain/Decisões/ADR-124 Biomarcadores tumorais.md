---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, biomarcadores, terapia-alvo, prontuario]
---
# ADR-124: Biomarcadores tumorais

## Contexto
A anatomia patológica registrava a imuno-histoquímica só como tipo de exame, com o laudo em texto. Não havia onde guardar, de forma estruturada, o HER2, os receptores hormonais, o PD-L1 ou as mutações que decidem a terapia-alvo. Também nada avisava uma prescrição de anti-HER2 sem HER2 positivo ou de anti-EGFR com KRAS mutado.

## Decisão
- **Catálogo com o tipo de resultado:**
  - percentual: RE, RP, Ki-67 e PD-L1 TPS;
  - escore: PD-L1 CPS e TMB;
  - HER2: IHQ 0 a 3+ e ISH;
  - mutação ou fusão (detectada, não detectada, inconclusiva, com a variante): EGFR, ALK, ROS1, BRAF, KRAS, NRAS, NTRK, BRCA somático e PIK3CA;
  - categórico: MSI e MMR.
- **Interpretação automática:**
  - RE e RP positivos a partir de 1% (até 10% = baixo);
  - HER2 positivo com 3+ ou ISH amplificado; HER2-low com 1+ ou 2+ sem amplificação; 2+ sem ISH = inconclusivo;
  - PD-L1 TPS ≥ 50% alto e ≥ 1% positivo; CPS ≥ 10 alto e ≥ 1 positivo;
  - TMB ≥ 10 mut/Mb alto; Ki-67 ≥ 20% alto; MSI-H e dMMR positivos.
- **Origem obrigatória** (uma das duas): o laudo de anatomia patológica do hospital (já laudado e do mesmo paciente) ou o laboratório externo. Também método, data e sítio da amostra, e se é primário, metástase ou biópsia líquida.
- **Vigentes:** o último válido de cada biomarcador.
- **Terapias-alvo elegíveis:** hormonioterapia, anti-HER2, trastuzumabe deruxtecana (HER2-low), inibidores de EGFR, ALK, ROS1, BRAF V600 + MEK, KRAS G12C, TRK, PARP e PI3K (com receptor hormonal positivo), imunoterapia (MSI-H, dMMR, TMB alto, PD-L1 TPS ≥ 50%).
- **Contraindicação:** anti-EGFR com KRAS ou NRAS mutado.
- **Prescrição de QT** (cálculo e prescrição) ganha alertas: anti-HER2 sem HER2 positivo ou low; contraindicação de anti-EGFR com RAS mutado.
- **Imutável:** o registro errado é invalidado com motivo e registrado de novo.
- Registram: recepção, farmácia e admin; a equipe consulta.

## Consequências
- **Migration 112:** `tumor_biomarkers`, com CHECK da origem (laudo AP ou laboratório externo) e da invalidação. O gatilho só deixa invalidar, uma vez. RLS e política.
- **API:** `GET /api/v1/biomarkers`, `/biomarkers/catalog`, `/biomarkers/patient`; `POST /biomarkers` e `/biomarkers/:id/invalidate`. `GET /records` traz `biomarcadores` (vigentes, elegíveis e contraindicadas).
- **Aba "Biomarcadores"** (prefixo `bm`); tipo `biomarcador` na linha do tempo; avisos de alvo e de contraindicação no resumo do prontuário.
- **e2e 98zzq** (função fora de `main`):
  - laudo pendente, permissões e validações;
  - interpretação de RE, HER2 (inconclusivo e low), Ki-67, EGFR, KRAS, PD-L1 e MSI;
  - alvos e contraindicações;
  - alerta na prescrição;
  - invalidação devolvendo o vigente anterior;
  - lista, catálogo, prontuário e linha do tempo;
  - gatilho, auditoria e RLS.
- **Pendências:**
  - revisar os limiares e as regras de alvo com a oncologia (dependem do tumor);
  - registrar o biomarcador direto da tela do laudo de anatomia patológica;
  - marcadores séricos (CEA, CA 15-3, PSA) continuam no laboratório.
