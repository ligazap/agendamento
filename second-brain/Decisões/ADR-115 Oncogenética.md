---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, genetica, prontuario]
---
# ADR-115: Oncogenética

## Contexto
De 5 a 10% dos cânceres são hereditários (BRCA1/2, PALB2, síndrome de Lynch, entre outros). Identificar o portador muda o tratamento (inibidores de PARP, cirurgia redutora de risco) e permite testar os parentes em cascata. As diretrizes (NCCN) dão critérios objetivos para o teste. Mesmo assim, a triagem costuma depender da memória do médico, e boa parte dos pacientes elegíveis nunca é encaminhada. O sistema não tinha registro de história familiar nem de resultado genético.

## Decisão
- **Triagem:**
  - os cânceres do paciente: tipo, idade ao diagnóstico e mama bilateral;
  - os da família: parente, grau de 1º a 3º, lado, tipo e idade;
  - ascendência judaica asquenaze e variante patogênica já conhecida na família.
- **Critérios calculados** (simplificação do NCCN; a decisão final é do aconselhamento):
  - mama até 50 anos;
  - triplo-negativo até 60;
  - mama masculina, ovário, pâncreas e próstata metastática;
  - dois primários de mama ou ovário;
  - ascendência asquenaze com câncer do espectro;
  - variante familiar;
  - parente de 1º ou 2º grau com câncer de alto risco;
  - dois ou mais parentes próximos com mama;
  - colorretal ou endométrio antes dos 50;
  - três casos do espectro de Lynch com um até 50 anos.
- Com ao menos um critério, o teste está "indicado"; sem critério, pode encaminhar com justificativa.
- **Fluxo:** indicado → encaminhado (serviço e data) → aconselhado (pré-teste: data, profissional, painel) → resultado. Uma avaliação em andamento por paciente.
  - O resultado traz laboratório, classificação (patogênica, provavelmente patogênica, VUS ou negativa) e, se patogênica, o gene, a variante e quantos parentes testar em cascata.
  - Recusa com motivo.
  - A história e os critérios não mudam; com resultado ou recusa, a avaliação encerra.
- **Prontuário:** variante patogênica no cabeçalho ("Variante patogênica em BRCA1") e a triagem na linha do tempo.
- **Indicadores de 12 meses:** triagens, % com indicação, % dos indicados encaminhados, testados, variantes patogênicas e os dias do encaminhamento ao resultado.

## Alternativas consideradas
- **Heredograma gráfico:** útil no aconselhamento, mas pesado para a triagem; a lista estruturada por parente basta para os critérios.
- **Modelos de risco (BOADICEA, PREMM5):** exigem dados que a triagem não colhe; ficam com o geneticista.
- **Testar sem aconselhamento pré-teste:** o fluxo exige o aconselhamento antes do resultado, como recomendam as diretrizes.

## Consequências
- **Migration 103:** `genetic_assessments`, uma em andamento por paciente. CHECKs de cada etapa e da variante; o gatilho impede mudar a história e a avaliação encerrada. RLS e política.
- **API:** `GET/POST /api/v1/genetic-assessments`, `GET /genetic-assessments/:id`, `POST /genetic-assessments/:id/refer`, `/counseling`, `/result`, `/decline`. `GET /records` traz `oncogenetica`.
- **Aba "Oncogenética"** (prefixo `og`); alerta no prontuário; tipo `oncogenetica` na linha do tempo.
- **e2e 98zzh:**
  - permissões e validação;
  - critérios de mama/ovário e de Lynch;
  - não indicado;
  - uma aberta por paciente;
  - ordem do fluxo;
  - justificativa;
  - resultado patogênico (gene, variante, cascata);
  - encerramento;
  - alerta e linha do tempo;
  - recusa;
  - gatilho;
  - indicadores;
  - auditoria e RLS.
- **Pendências:** revisar os critérios com o serviço de genética; triagem pelo questionário pré-consulta; carta para os parentes testarem em cascata.
