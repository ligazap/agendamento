---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, hipersensibilidade, dessensibilizacao, platina, taxano]
---
# ADR-140: Dessensibilização após reação de hipersensibilidade

## Contexto
A reação de hipersensibilidade a platina ou taxano não precisa tirar a droga do tratamento. A dessensibilização em 12 passos (protocolo do Brigham and Women's) permite reexpor o paciente com segurança. A exceção é a reação cutânea grave (Stevens-Johnson, NET, DRESS), que contraindica a reexposição. A enfermagem já registrava a reação, mas não havia o plano de dessensibilização nem o bloqueio.

## Decisão
- **Plano por paciente e droga:**
  - a reação de origem (data, grau, imediata ou tardia);
  - se foi cutânea grave;
  - o teste cutâneo, a triptase e a pré-medicação;
  - um plano ativo por droga.
- **Reação cutânea grave:** reexposição contraindicada, sem dose-alvo e sem sessões.
- **Demais reações: 12 passos para a dose-alvo.**
  - Três bolsas de 250 mL, a 1:100, 1:10 e 1:1 da concentração final.
  - Taxas de 2, 5, 10, 20 / 5, 10, 20, 40 / 10, 20, 40 e 80 mL/h, com 15 minutos por passo.
  - O 12º passo completa a dose; a tabela mostra a dose e a acumulada de cada passo.
- **Sessão:** os passos concluídos e a reação (passo e grau). O desfecho sai daí: concluída, concluída com reação ou interrompida. A sessão errada é invalidada.
- **Prescrição de QT:**
  - droga com plano ativo: avisa a dessensibilização, e se a última sessão foi interrompida ou teve reação;
  - contraindicada: bloqueia (409 `REEXPOSICAO_CONTRAINDICADA`).
- **Plano:** só pode ser encerrado, com motivo.

## Consequências
- **Migration 128:** `desensitization_plans` e `desensitization_sessions`. Os gatilhos só deixam encerrar o plano e invalidar a sessão. RLS e política.
- **API:**
  - `GET /api/v1/desensitization`, `/desensitization/patient` e `/desensitization/:id`;
  - `POST /desensitization`, `/desensitization/:id/sessions`, `/desensitization/sessions/:id/invalidate` e `/desensitization/:id/close`.
- `GET /records` traz `dessensibilizacao`.
- **Aba "Dessensibilização"** (prefixo `dz`); tipo `dessensibilizacao` na linha do tempo; aviso no prontuário.
- **e2e 98zzzg.**
