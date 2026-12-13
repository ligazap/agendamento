---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, cardio-oncologia, antraciclina, anti-her2, prescricao]
---
# ADR-129: Cardio-oncologia (vigilância da FEVE)

## Contexto
Antraciclinas e anti-HER2 (trastuzumabe, pertuzumabe) causam disfunção ventricular. As diretrizes (ESC 2022) pedem FEVE de base, ecocardiogramas seriados e a suspensão do anti-HER2 quando a FEVE cai. Antes, a cardiotoxicidade só existia como evento de toxicidade e como texto no plano de sobrevivência; nada impedia prescrever trastuzumabe com a FEVE em queda.

## Decisão
- **Caso por paciente:** os agentes (antraciclina, anti-HER2, outro), o risco basal (HFA-ICOS) e o intervalo entre os ecocardiogramas (30 a 180 dias). Um caso ativo por paciente.
- **Exame:** a FEVE (eco, eco 3D, ressonância ou MUGA), o GLS opcional e os sintomas, com laudo de médico ativo, em ordem de data.
  - O primeiro exame válido é a **base**.
  - Nos seguintes, o sistema calcula a queda em pontos desde a base e classifica:
    - **alerta:** queda ≥ 10 pontos ou FEVE < 50%;
    - **disfunção:** as duas juntas, FEVE < 40% ou sintomas;
    - **normal:** nenhum dos casos acima.
- **Suspensão do anti-HER2:** alerta ou disfunção num caso com anti-HER2 suspende o anti-HER2.
  - O cálculo da prescrição de QT mostra "ANTI-HER2 SUSPENSO" em primeiro.
  - Prescrever um protocolo com trastuzumabe ou pertuzumabe dá 409 `ANTI_HER2_SUSPENSO`.
  - A suspensão só sai pela liberação médica, com motivo. Invalidar o exame não libera.
- **Alertas:** sem exame de base; FEVE de base < 50%; disfunção (encaminhar à cardio-oncologia); eco atrasado (último exame mais o intervalo); anti-HER2 suspenso.
- **Na prescrição:**
  - antraciclina ou anti-HER2 sem caso aberto vira alerta;
  - com caso aberto, avisa a falta de base e o eco atrasado.
- **Exame imutável:** só o último válido pode ser invalidado. Encerramento com motivo.
- Registram: recepção e admin; a equipe consulta.

## Consequências
- **Migration 117:** `cardio_onc_cases` e `cardio_onc_echos`. Os gatilhos só deixam mudar a suspensão e encerrar o caso, e invalidar o exame uma vez. RLS e política.
- **API:**
  - `GET /api/v1/cardio-oncology`, `/cardio-oncology/patient` e `/cardio-oncology/:id`;
  - `POST /cardio-oncology`, `/cardio-oncology/:id/echos`, `/cardio-oncology/echos/:id/invalidate`, `/cardio-oncology/:id/release` e `/cardio-oncology/:id/close`.
- `GET /records` traz `cardio_oncologia`, numa consulta junto com Khorana, G-CSF, G8 e oncogenética para manter o teto de 30 consultas.
- **Aba "Cardio-oncologia"** (prefixo `cd`); tipo `cardio` na linha do tempo; aviso no resumo do prontuário.
- **e2e 98zzv:** inclui a prescrição bloqueada e a liberação.
