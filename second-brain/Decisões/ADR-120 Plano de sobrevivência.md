---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, sobrevivencia, portal, prontuario]
---
# ADR-120: Plano de cuidados de sobrevivência

## Contexto
Ao fim do tratamento, o paciente volta para o médico de família e outros especialistas sem um resumo do que fez nem do que deve vigiar. Faltam, por exemplo, o ecocardiograma depois de antraciclina, a densitometria com inibidor de aromatase e o TSH depois de radioterapia de pescoço. O Institute of Medicine e a ASCO recomendam entregar um plano de cuidados de sobrevivência (survivorship care plan). O sistema não tinha esse documento.

## Decisão
- **Plano emitido pelo médico** depois do fim do tratamento, com:
  - diagnóstico, data e estadiamento;
  - tratamentos (tipo, descrição, início e fim, dentro do período do tratamento) e os agentes de risco;
  - efeitos tardios a vigiar;
  - seguimento programado;
  - recomendações.
- **Efeitos tardios sugeridos pelos agentes:**
  - antraciclina, trastuzumabe e RT torácica → cardiotoxicidade;
  - platina e taxano → neuropatia (a platina também → audição e rim);
  - bleomicina e RT torácica → pulmão;
  - alquilante → segunda neoplasia e fertilidade;
  - inibidor de aromatase → osso;
  - tamoxifeno → endométrio e trombose;
  - imunoterapia → tireoide e adrenal;
  - RT pélvica → intestino, bexiga e sexualidade;
  - RT de cabeça e pescoço → tireoide e boca;
  - de todo sobrevivente: recidiva, cansaço e saúde emocional;
  - o médico acrescenta outros.
- **Seguimento:** "item, a cada N meses, por M anos" a partir do fim do tratamento; o sistema mostra as próximas datas.
- **Imutável:** o plano emitido não muda; um novo substitui o vigente.
- **Portal:** o paciente vê o plano vigente e o próximo item, e lê e imprime a página do plano.
- **Indicadores de 12 meses:** planos emitidos, % em até 90 dias do fim do tratamento e a mediana de dias.
- Emitem: recepção, farmácia e admin (com o médico informado); a equipe consulta.

## Consequências
- **Migration 108:** `survivorship_plans`.
  - Um vigente por paciente; CHECKs das datas e da substituição.
  - O gatilho só deixa passar de vigente a substituído, uma vez.
  - RLS e política.
- **API:** `GET /api/v1/survivorship`, `/survivorship/late-effects?agentes=`, `/survivorship/patient`, `/survivorship/:id`; `POST /survivorship`. `GET /records` traz `sobrevivencia`.
- **Portal:** cartão "Seu plano de cuidados" e a página `/portal/sobrevivencia`, sem script.
- **Teto de consultas do portal:** os cartões de distress e de sobrevivência vêm numa consulta só.
- **Aba "Sobrevivência"** (prefixo `sv`); tipo `sobrevivencia` na linha do tempo.
- **e2e 98zzm:**
  - permissões e validações;
  - efeitos sugeridos;
  - emissão com o seguimento;
  - substituição;
  - portal (cartão, página, sem plano);
  - prontuário e linha do tempo;
  - indicadores;
  - gatilho;
  - auditoria e RLS.
- **Pendências:**
  - lista de quem terminou o tratamento sem plano, a partir da quimioterapia e da radioterapia;
  - lembrete do seguimento pelo LigaZap;
  - revisar os efeitos e intervalos com a oncologia.
