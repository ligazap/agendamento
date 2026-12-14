---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, confirmacao, lista-de-espera, whatsapp, ligazap]
---
# ADR-194: Liberação automática de vagas não confirmadas

## Contexto
A confirmação ativa (ADR-143) e o lembrete do dia (ADR-192) dependem da recepção liberar a vaga de quem não confirma. Em agendas cheias, a vaga ociosa só aparece tarde demais para o encaixe ou para a lista de espera.

## Decisão
- **Regra do hospital:** liberar N horas antes (1 a 72), aviso X horas antes da liberação (0 a 48; 0 = sem aviso) e os tipos (consultas e exames; cirurgia e infusão ficam de fora, pelo preparo, leito e estoque). Uma regra ativa; a nova substitui a anterior; só é desativada.
- **pg_cron (`enqueue_auto_release`, a cada 10 min):**
  - aviso `appointment.release_warning` para quem continua "agendado", tem WhatsApp e foi marcado antes da janela do aviso; deduplicado em `notification_log` (kind `release_warn`);
  - marca em `auto_release_marks` o agendamento ainda "agendado" depois do prazo, antes do início, marcado antes do prazo e, com aviso ligado, avisado. Quem não recebeu o aviso (sem WhatsApp) não é liberado.
- **Cancelamento pelo app:** o pg_cron não roda o cancelamento completo (estoque, leitos, teleconsulta, fila de espera, evento). O app processa as marcas em segundo plano depois de cada busca de horários da equipe ou do bot, numa transação própria (não pesa na leitura; a vaga aparece na busca seguinte), e no "Processar agora" da recepção. Sem taxa de cancelamento. Quem confirmou nesse meio-tempo fica "ignorado". Motivo: "Sem confirmação até o prazo: vaga liberada automaticamente"; o evento `appointment.cancelled` leva `liberacao_automatica: true`.
- **Painel:** sem confirmação nas próximas 24 h (com a hora da liberação e se foi avisado) e as liberações dos últimos 7 dias.

## Consequências
- **Migration 179:** `auto_release_rules` e `auto_release_marks` (RLS, política, gatilhos de guarda; o worker lê a regra e insere a marca) e a função `enqueue_auto_release` (EXECUTE só para o worker), no pg_cron.
- **API:** `GET /api/v1/auto-release`, `POST /auto-release/settings`, `POST /auto-release/settings/deactivate`, `POST /auto-release/process`.
- **LigaZap:** assinar `appointment.release_warning`; a resposta 1 confirma (`PATCH /appointments/{id}/confirm`).
- Com `RUN_WORKER=false` e ninguém buscando horários, a marca espera a próxima busca ou o "Processar agora". O painel mostra as pendentes.
