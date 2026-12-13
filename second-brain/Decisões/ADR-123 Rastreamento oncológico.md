---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, rastreamento, prevencao, ligazap]
---
# ADR-123: Rastreamento oncológico

## Contexto
O sistema acompanhava quem já tinha câncer, mas não o rastreio de quem ainda não tem: não sabia quem estava atrasado na mamografia ou no preventivo, nem se um exame alterado tinha sido encaminhado. O cadastro de pacientes não tem sexo (e a view cifrada de pacientes é sensível de mexer), então o público dos programas femininos é confirmado na inscrição.

## Decisão
- **Programas** (diretrizes do INCA e do Ministério da Saúde):
  - mama: mulheres de 50 a 69 anos, mamografia a cada 2 anos;
  - colo do útero: mulheres de 25 a 64 anos, citopatológico anual até dois negativos seguidos, depois a cada 3 anos;
  - colorretal: 50 a 75 anos, sangue oculto nas fezes anual.
- **Inscrição pela equipe:** a idade precisa estar na faixa; mama e colo exigem confirmar o sexo feminino. Candidatos: pacientes na faixa etária ainda sem inscrição.
- **Exame:** a classificação define o desfecho e a próxima data:
  - mama: BI-RADS 0 complementa em 1 mês; 1 e 2 normais; 3 controle em 6 meses; 4 a 6 alterado;
  - colo: insatisfatório repete em 3 meses; ASC-US e LSIL controle em 6 meses; ASC-H, AGC, HSIL e carcinoma alterados;
  - colorretal: amostra inadequada repete em 1 mês; positivo alterado.
- **Alterado:** exige o encaminhamento (para onde) e depois o resultado da investigação (câncer confirmado, lesão precursora, benigno ou perda de seguimento). Câncer confirmado encerra a inscrição; benigno volta à rotina.
- **Situação:** em dia, atrasado, nunca rastreado, alterado sem encaminhamento, em investigação, perda de seguimento ou encerrado.
- **Convocação pelo LigaZap** (evento `screening.invitation`), disparada pela recepção ou admin:
  - só quem nunca fez ou está atrasado, com WhatsApp;
  - sem quem se opôs a mensagens não essenciais (LGPD) nem quem foi convidado nos últimos 30 dias;
  - a mensagem não traz resultado de exame.
- **Painel por programa:** cobertura (em dia ou em investigação), atrasados, nunca rastreados, alterados sem encaminhamento, e em 12 meses alterados, cânceres e a mediana de dias até o encaminhamento.

## Consequências
- **Migration 111:** `screening_participants`, `screening_exams` e `screening_invitations` (só inserção).
  - Uma inscrição ativa por paciente e programa.
  - Gatilhos: o exame só recebe o encaminhamento e o resultado, uma vez cada; a inscrição encerrada não reabre.
  - RLS e política.
- **API:** `GET /api/v1/screening?programa=&situacao=`, `/screening/candidates`, `/screening/patient`, `/screening/participants/:id`; `POST /screening/participants`, `/participants/:id/exams`, `/participants/:id/close`, `/screening/exams/:id/refer`, `/exams/:id/resolve` e `/screening/invitations`. `GET /records` traz `rastreamento`. Evento documentado em `docs/PAYLOADS.md`.
- **Aba "Rastreamento"** (prefixo `ra`); tipo `rastreamento` na linha do tempo.
- **e2e 98zzp** (função fora de `main`):
  - faixa e público;
  - candidatos;
  - classificações e próximas datas (inclusive os 3 anos do colo);
  - alterado, encaminhamento e câncer encerrando a inscrição;
  - convocação com mensagem, intervalo de 30 dias e permissão;
  - painel, histórico, prontuário e linha do tempo;
  - gatilhos, auditoria e RLS.
- **Correções do e2e** (dependiam do dia e da hora):
  - check-up (11zr): dias úteis distintos e devolutiva no primeiro dia com agenda de mastologia;
  - teleconsulta: a lista do dia usa o dia da consulta, que perto da meia-noite já é amanhã.
- **Pendências:**
  - sexo no cadastro de pacientes, para listar candidatas sem confirmação;
  - convocação automática pelo worker;
  - ligar o encaminhamento ao módulo de encaminhamentos e o exame aos laudos.
