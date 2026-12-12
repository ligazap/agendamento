---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, enfermagem, seguranca-do-paciente, prontuario]
---
# ADR-112: Escalas de risco (Morse e Braden)

## Contexto
Queda e lesão por pressão são metas do Programa Nacional de Segurança do Paciente (RDC 36/2013). Os protocolos pedem avaliar o risco na admissão, reavaliar no prazo e aplicar a prevenção conforme o risco. O paciente oncológico tem mais risco: anemia, neuropatia, sedação, caquexia e restrição ao leito. O sistema notificava quedas e lesões na Segurança do paciente (ADR-022), mas não registrava o risco nem a prevenção antes do evento.

## Decisão
- **Morse (queda):** seis itens:
  - história de queda (25);
  - diagnóstico secundário (15);
  - auxílio para andar (0, 15 ou 30);
  - terapia endovenosa (20);
  - marcha (0, 10 ou 20);
  - estado mental (0 ou 15).
  - Risco: baixo de 0 a 24, moderado de 25 a 44, alto com 45 ou mais.
- **Braden (lesão por pressão):** seis itens de 1 a 4 (fricção e cisalhamento, de 1 a 3).
  - Risco: sem risco de 19 a 23, baixo de 15 a 18, moderado de 13 a 14, alto de 10 a 12, muito alto com 9 ou menos.
- O sistema soma os pontos e classifica o risco; quem avalia é um enfermeiro ativo. Cenário: internação, central de infusão, pronto atendimento, ambulatório ou home care.
- **Prevenção:** risco acima de baixo exige ao menos uma medida da lista de cada escala.
  - Queda: sinalização, grades, cama baixa, campainha, acompanhante, auxílio, calçado, iluminação, banheiro programado, revisão de remédios.
  - Pele: decúbito a cada 2 h, colchão, proeminências, calcanhares, hidratação, umidade, cabeceira, nutrição.
- **Internação:** a primeira avaliação abre o acompanhamento do paciente, que vigia as duas escalas até a alta.
  - Reavaliar em 24 h com risco alto ou muito alto e em 48 h nos demais; a escala nunca feita fica pendente.
  - A fila mostra primeiro quem está atrasado.
  - O acompanhamento encerra por alta, transferência, óbito ou outro motivo (com nota).
- **Prontuário:** o cabeçalho mostra o alerta do último risco acima de baixo, por exemplo "Risco alto de queda (Morse 55)". A linha do tempo traz as avaliações.
- **Indicadores de 30 dias:** avaliações, % com risco por escala, e as quedas e lesões por pressão notificadas, com o % dos pacientes que tinham avaliação antes do evento.
- A avaliação não muda depois de gravada: o app só lê e insere, e um gatilho reforça isso.

## Alternativas consideradas
- **Escala de Humpty Dumpty ou Waterlow:** pediátrica ou menos usada no Brasil; Morse e Braden têm validação brasileira e são as mais adotadas.
- **Prazo de reavaliação configurável por setor:** útil (UTI reavalia Braden todo dia), mas fica para quando houver setores no cadastro.
- **Ligar ao mapa de leitos:** as reservas de leito são por agendamento; o acompanhamento próprio é mais simples e cobre a internação.

## Consequências
- **Migration 100:**
  - `risk_followups`: um aberto por paciente; encerrado não muda.
  - `risk_assessments`: o app só lê e insere; CHECKs de faixa de pontos, de prevenção e de cenário; o gatilho barra a alteração e a avaliação em acompanhamento encerrado.
  - RLS e política nas duas.
- **API:** `GET /api/v1/risk-assessments` (fila e indicadores), `GET /risk-assessments/patient?prontuario=`, `POST /risk-assessments`, `POST /risk-followups/:id/close`. `GET /records` traz `riscos`.
- **Aba "Escalas de risco"** (prefixo `er`); alerta no cabeçalho do prontuário; tipo `escala_risco` na linha do tempo.
- **e2e 98zze:**
  - permissões e validação;
  - Morse baixo e alto;
  - exigência de prevenção;
  - abertura do acompanhamento e prazos de 24 e 48 h;
  - pendência da Braden;
  - Braden muito alto;
  - alerta no prontuário e linha do tempo;
  - imutabilidade;
  - alta e reabertura;
  - indicadores com a queda notificada;
  - auditoria e RLS.
- **Pendências:** validar as listas de prevenção com a enfermagem; prazo por setor; lembrete da reavaliação na escala de enfermagem.
