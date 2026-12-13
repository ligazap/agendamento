---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, hematologia, lise-tumoral, prescricao]
---
# ADR-134: Síndrome de lise tumoral, risco e profilaxia

## Contexto
A síndrome de lise tumoral (SLT) é uma emergência oncológica, mais comum nas leucemias agudas e nos linfomas agressivos. A profilaxia (hidratação, alopurinol, rasburicase) depende do risco. O sistema não estratificava o risco nem registrava o plano.

## Decisão
- **Risco** (Cairo-Coiffier 2010, simplificado):
  - **Burkitt e LLA:** alto com LDH ≥ 2 × LSN ou leucócitos ≥ 100.000; senão, intermediário.
  - **LMA:** alto com leucócitos ≥ 100.000; intermediário com leucócitos ≥ 25.000 ou LDH ≥ 2 × LSN.
  - **Linfoma agressivo com LDH > LSN:** alto com massa volumosa; senão, intermediário.
  - **LLC com leucócitos ≥ 50.000:** intermediário.
  - **Tumor sólido volumoso com LDH > LSN:** intermediário.
  - **Os demais:** baixo.
  - **Ajustes:** intermediário com disfunção renal sobe para alto; SLT laboratorial também é risco alto.
- **Critérios de Cairo-Bishop:**
  - SLT laboratorial: pelo menos 2 de ácido úrico ≥ 8, potássio ≥ 6, fósforo ≥ 4,5 e cálcio ≤ 7 mg/dL;
  - SLT clínica: laboratorial com creatinina ≥ 1,5 × o limite.
- **Profilaxia recomendada:**
  - baixo: hidratação;
  - intermediário: alopurinol (o febuxostate também conta);
  - alto: rasburicase. Na deficiência de G6PD, o recomendado é alopurinol, e a rasburicase é bloqueada.
- **Plano** registrado uma vez. Sem o agente recomendado, exige motivo.
- **Na prescrição de QT:**
  - esquema hematológico no 1º ciclo sem avaliação nos últimos 30 dias gera alerta;
  - risco intermediário ou alto sem plano gera alerta;
  - SLT laboratorial gera alerta;
  - o plano registrado aparece.
- **Avaliação imutável:** invalidada com motivo.

## Consequências
- **Migration 122:** `tls_assessments`. O gatilho só deixa registrar o plano e invalidar, uma vez cada. RLS e política.
- **API:** `GET /api/v1/tumor-lysis`, `/tumor-lysis/patient` e `/tumor-lysis/:id`; `POST /tumor-lysis`, `/tumor-lysis/:id/plan` e `/tumor-lysis/:id/invalidate`.
- `GET /records` traz `lise_tumoral`.
- **Aba "Lise tumoral"** (prefixo `sl`); tipo `lise_tumoral` na linha do tempo; aviso no prontuário.
- **e2e 98zzza.**
