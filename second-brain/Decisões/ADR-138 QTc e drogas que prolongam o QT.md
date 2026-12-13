---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, qtc, ecg, cardiotoxicidade]
---
# ADR-138: ECG com QTc antes de drogas que prolongam o QT

## Contexto
Ribociclibe, trióxido de arsênio, vandetanibe, nilotinibe e outras drogas prolongam o QT, com risco de torsades de pointes. As bulas pedem ECG antes e durante o tratamento e suspensão acima de 500 ms. Potássio e magnésio baixos e outras drogas, como a ondansetrona, somam o risco. O sistema não registrava o QTc.

## Decisão
- **ECG com a FC e o QT medidos:** o sistema calcula o QTc de Fridericia (QT / ∛RR) e a variação sobre o primeiro ECG válido do paciente (base).
- **Classificação:**
  - normal: abaixo de 450 ms no homem, ou 460 ms na mulher;
  - limítrofe;
  - prolongado: 470 ms ou mais no homem, ou 480 ms ou mais na mulher;
  - crítico: acima de 500 ms, ou aumento acima de 60 ms sobre a base.
- **Potássio e magnésio:** os informados, ou os do laboratório dos últimos 7 dias. K < 3,5 ou Mg < 1,8 avisa. Outras drogas que prolongam o QT ficam listadas.
- **Liberação médica do crítico:** com motivo, uma vez.
- **Prescrição de QT com droga de risco:**
  - último ECG crítico sem liberação: bloqueia (409 `QTC_CRITICO`);
  - sem ECG nos últimos 30 dias: avisa;
  - crítico liberado, prolongado ou eletrólitos baixos: avisa.

## Consequências
- **Migration 126:** `qtc_ecgs`. O gatilho só deixa liberar e invalidar, uma vez cada. RLS e política.
- **API:**
  - `GET /api/v1/qtc`, `/qtc/patient` e `/qtc/:id`;
  - `POST /qtc`, `/qtc/:id/release` e `/qtc/:id/invalidate`.
- `GET /records` traz `qtc`.
- **Aba "QTc"** (prefixo `ek`, já que `qt` é da prescrição de QT); tipo `qtc` na linha do tempo; aviso no prontuário.
- **e2e 98zzze.**
