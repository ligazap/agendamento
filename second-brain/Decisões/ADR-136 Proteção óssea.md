---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, metastase-ossea, bisfosfonato, denosumabe]
---
# ADR-136: Agente de proteção óssea (ácido zoledrônico, pamidronato, denosumabe)

## Contexto
Bisfosfonatos e denosumabe reduzem os eventos esqueléticos na metástase óssea e no mieloma. Os riscos são a osteonecrose de mandíbula, a hipocalcemia e a toxicidade renal. A prevenção pede avaliação odontológica antes de começar, cálcio e vitamina D, e a dose ajustada pelo clearance. O sistema não tinha esse acompanhamento.

## Decisão
- **Curso por paciente:** o agente, a indicação (metástase óssea, mieloma, hipercalcemia, perda óssea pelo tratamento) e o intervalo em semanas. Um curso aberto por paciente.
- **Avaliação odontológica** antes de abrir o curso, ou a dispensa com motivo. Sem nenhuma das duas, 422.
- **Dose:** registra o cálcio corrigido, a creatinina, o peso e o sexo; o clearance é calculado por Cockcroft-Gault, com a idade pela data de nascimento. O sistema calcula a dose:
  - ácido zoledrônico: 4 mg (> 60 mL/min), 3,5 mg (50 a 60), 3,3 mg (40 a 49) ou 3 mg (30 a 39);
  - pamidronato: 90 mg;
  - nenhum dos dois abaixo de 30 mL/min;
  - denosumabe: 120 mg (60 mg na perda óssea pelo tratamento), sem ajuste renal.
- **Bloqueios da dose:**
  - cálcio corrigido < 8,5;
  - sintoma na mandíbula (suspender o curso e encaminhar);
  - denosumabe sem cálcio e vitamina D, fora da hipercalcemia;
  - dose antes do intervalo, com tolerância de 7 dias.
- **Curso:** pode ser suspenso, com ou sem suspeita de osteonecrose, e retomado, com motivo; encerrado com motivo.
- **Alertas:** dose atrasada; suspeita de osteonecrose; avaliação odontológica dispensada; denosumabe com clearance < 30 (hipocalcemia grave).
- **Dose imutável:** invalidada com motivo.

## Consequências
- **Migration 124:** `bone_agent_courses` e `bone_agent_doses`. Os gatilhos só deixam suspender, retomar e encerrar o curso, e invalidar a dose uma vez. RLS e política.
- **API:**
  - `GET /api/v1/bone-agents`, `/bone-agents/patient` e `/bone-agents/:id`;
  - `POST /bone-agents`, `/bone-agents/:id/doses`, `/bone-agents/doses/:id/invalidate`, `/bone-agents/:id/suspend`, `/bone-agents/:id/resume` e `/bone-agents/:id/close`.
- `GET /records` traz `protecao_ossea`.
- **Aba "Proteção óssea"** (prefixo `os`); tipo `protecao_ossea` na linha do tempo; aviso no prontuário.
- **e2e 98zzzc.**
