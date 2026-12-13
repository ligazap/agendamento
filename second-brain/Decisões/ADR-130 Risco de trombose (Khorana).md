---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, trombose, khorana, prescricao]
---
# ADR-130: Risco de trombose antes da quimioterapia (escore de Khorana)

## Contexto
O tromboembolismo venoso é causa importante de morte no paciente em quimioterapia ambulatorial. O escore de Khorana separa quem se beneficia de profilaxia (ASCO 2023: considerar apixabana, rivaroxabana ou HBPM com escore ≥ 2). O sistema não calculava o escore nem registrava a decisão.

## Decisão
- **Pontos:**
  - sítio do tumor: estômago e pâncreas valem 2; pulmão, linfoma, ginecológico, bexiga e testículo valem 1;
  - plaquetas ≥ 350.000, hemoglobina < 10 g/dL ou eritropoetina, leucócitos > 11.000 e IMC ≥ 35 valem 1 cada.
- **Exames:** os informados ou, quando faltam, os do hemograma liberado nos últimos 30 dias, com o pedido de origem. Sem nenhum dos dois, 422 `EXAMES_OBRIGATORIOS`.
- **Risco:** 0 baixo; 1 a 2 intermediário; ≥ 3 alto. Escore ≥ 2 sugere profilaxia e pede a decisão.
- **Decisão**, registrada uma vez:
  - profilaxia, com o anticoagulante (apixabana, rivaroxabana, enoxaparina ou dalteparina);
  - sem profilaxia, com motivo;
  - contraindicada, com motivo.
- **Na prescrição de QT:**
  - 1º ciclo sem Khorana nos últimos 90 dias;
  - escore ≥ 2 sem decisão;
  - profilaxia em curso (informativo).
- **Avaliação imutável:** invalidada com motivo, nunca editada.
- Registram: recepção e admin; a equipe consulta.

## Consequências
- **Migration 118:** `khorana_assessments`. O gatilho só deixa registrar a decisão e invalidar, uma vez cada. RLS e política.
- **API:** `GET /api/v1/khorana`, `/khorana/patient` e `/khorana/:id`; `POST /khorana`, `/khorana/:id/decision` e `/khorana/:id/invalidate`.
- `GET /records` traz `khorana`.
- **Aba "Risco de trombose"** (prefixo `kh`); tipo `khorana` na linha do tempo; aviso no resumo do prontuário com escore ≥ 2.
- **e2e 98zzw.**
