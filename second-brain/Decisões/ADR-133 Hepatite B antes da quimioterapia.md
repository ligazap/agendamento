---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, hepatite-b, reativacao, prescricao]
---
# ADR-133: Triagem de hepatite B antes da quimioterapia

## Contexto
A reativação do vírus da hepatite B durante a quimioterapia ou a imunossupressão pode causar hepatite fulminante. Com anti-CD20 (rituximabe), o risco é alto. A ASCO (2020) recomenda triar todos os pacientes antes do tratamento com HBsAg e anti-HBc, e fazer profilaxia antiviral conforme o caso. Antes, a hepatite B só existia no sistema como vacina.

## Decisão
- **Triagem:**
  - HBsAg e anti-HBc total, obrigatórios;
  - anti-HBs e HBV-DNA, quando feitos;
  - o risco de reativação da terapia: alto (anti-CD20, transplante), moderado (QT padrão, corticoide prolongado) ou baixo.
- **Categoria:**
  - infecção crônica (HBsAg+);
  - infecção resolvida (HBsAg− e anti-HBc+);
  - imune por vacina (só anti-HBs+);
  - suscetível.
- **Conduta indicada:**
  - **profilaxia antiviral** (entecavir ou tenofovir): HBsAg+, ou anti-HBc+ com risco alto;
  - **monitoramento** de HBV-DNA e ALT: anti-HBc+ com risco moderado ou baixo;
  - **vacinação:** suscetível;
  - **nenhuma:** imune por vacina.
- **Decisão** registrada uma vez. Diferente da indicação, exige motivo. Profilaxia exige o antiviral.
- **Na prescrição de QT:**
  - anti-CD20 (rituximabe, obinutuzumabe, ofatumumabe) sem triagem nos últimos 12 meses **bloqueia** a prescrição (409 `TRIAGEM_HBV_PENDENTE`);
  - outra QT sem triagem gera alerta;
  - indicação sem decisão gera alerta;
  - a profilaxia, o monitoramento e a recusa aparecem na prescrição.
- **Triagem imutável:** invalidada com motivo.

## Consequências
- **Migration 121:** `hbv_screenings`. O gatilho só deixa registrar a decisão e invalidar, uma vez cada. RLS e política.
- **API:** `GET /api/v1/hbv-screenings`, `/hbv-screenings/patient` e `/hbv-screenings/:id`; `POST /hbv-screenings`, `/hbv-screenings/:id/decision` e `/hbv-screenings/:id/invalidate`.
- `GET /records` traz `hepatite_b`.
- **Aba "Hepatite B"** (prefixo `hb`); tipo `hepatite_b` na linha do tempo; aviso no prontuário.
- **e2e 98zzz.**
