---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, mama, linfedema, reabilitacao]
---
# ADR-128: Acompanhamento de linfedema

## Contexto
O linfedema do braço é uma sequela frequente da cirurgia axilar e da radioterapia da mama. Detectado no estágio subclínico, responde à fisioterapia; tarde, fica crônico. O sistema não registrava a perimetria nem avisava quem não tinha sido encaminhado.

## Decisão
- **Caso por braço em risco:** o lado, a cirurgia e a data, o esvaziamento axilar, a radioterapia e os fatores de risco. Um caso ativo por braço.
- **Perimetria:** a circunferência dos dois braços no punho e a 10, 20, 30 e 40 cm dele, feita por médico, enfermeiro ou fisioterapeuta.
- **Cálculo:**
  - o volume pela soma de troncos de cone: V = h·(C1² + C1·C2 + C2²)/12π;
  - a diferença entre os braços;
  - a mudança relativa de volume (RVC) desde a primeira medida: (A2·U1)/(U2·A1) − 1.
- **Classificação** pela RVC (pela diferença na primeira medida): < 5% sem linfedema; 5 a 10% subclínico; ≥ 10% linfedema. O estágio ISL (0 a III) e os sintomas vêm do profissional.
- **Alertas:** linfedema sem encaminhamento à fisioterapia; subclínico (orientar e reavaliar); sem perimetria há mais de 90 dias; sem perimetria de base.
- **Encaminhamento à fisioterapia** registrado no caso, uma vez. Encerramento com motivo.
- **Medida imutável:** só a última válida pode ser invalidada; medidas em ordem de data.
- Registram: recepção e admin; a equipe consulta.

## Consequências
- **Migration 116:** `lymphedema_cases` e `lymphedema_measurements`. Os gatilhos só deixam encaminhar e encerrar o caso e invalidar a medida, uma vez cada. RLS e política.
- **API:** `GET /api/v1/lymphedema`, `/lymphedema/patient` e `/lymphedema/:id`; `POST /lymphedema`, `/lymphedema/:id/measurements`, `/lymphedema/measurements/:id/invalidate`, `/lymphedema/:id/refer` e `/lymphedema/:id/close`. `GET /records` traz `linfedema`.
- **Aba "Linfedema"** (prefixo `lf`); tipo `linfedema` na linha do tempo; aviso no resumo do prontuário.
- **e2e 98zzu:**
  - validações;
  - volumes, RVC e as três classes;
  - invalidação;
  - ISL e sintomas;
  - prontuário e encaminhamento;
  - painel e linha do tempo;
  - encerramento, gatilhos, auditoria e RLS.
- **Pendências:**
  - bioimpedância (L-Dex) como alternativa à perimetria;
  - membro inferior (ginecológico, melanoma);
  - agendar a perimetria trimestral pelo retorno programado.
