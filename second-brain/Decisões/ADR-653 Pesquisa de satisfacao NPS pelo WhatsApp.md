# ADR-653 — Pesquisa de satisfação (NPS) pelo WhatsApp

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 265

## Contexto
A pesquisa de satisfação por atendimento já existe (NPS 0–10, tabela `satisfaction_surveys`, ADR-041), com tela e NPS do mês no SAC/Ouvidoria, mas só era registrada pela equipe (presencial, telefone, site). Faltava **pedir a avaliação automaticamente pelo WhatsApp** depois do atendimento e **capturar a resposta** do paciente.

## Decisão
- Regra por hospital em `satisfaction_survey_rules` (uma ativa, só desativa; gatilho de imutabilidade como o lembrete do dia): `hours_after` (1 a 720) e os tipos de atendimento. Sem regra, o NPS por WhatsApp fica **desligado** (opt-in).
- Envio pelo worker (pg_cron no Supabase; `src/worker.ts` local): `enqueue_satisfaction_surveys()` enfileira o evento **`appointment.survey`** para atendimentos **realizados** entre N e N+48 horas atrás, com telefone, **consentimento de pesquisa de satisfação** (LGPD, ADR-086; último registro = concedido) e **sem pesquisa já registrada**. Deduplicado em `notification_log` (kind `survey`).
- Captura: o paciente responde a nota pelo próprio WhatsApp. O conector chama a operação existente `pedidoConversa` (ADR-345/348) com `tipo=resposta`, `assunto=pesquisa`, `referencia=<protocolo>`, `texto=<nota e comentário>`. O Croft extrai a nota 0–10 (e o comentário) e grava em `satisfaction_surveys` (canal `whatsapp`, reusando `ouvidoria.registrarPesquisa`): entra no NPS do mês e o detrator ainda vira reclamação com um clique. Sem número na resposta, pede a nota; pesquisa já respondida agradece.
- Sem nova operação no conector nem mudança no contrato (reusa `pedidoConversa`).

## Segurança
`satisfaction_survey_rules`: RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a `ligasystem_app` (sem DELETE) e SELECT a `ligasystem_worker` (envio); REVOKE anon/authenticated. Configurar é só admin (`allow('admin')`); ler é STAFF. Tudo auditado (inclusão, desativação, registro da pesquisa). A mensagem não leva dado clínico.

## Alternativas
- Enviar sem consentimento: recusado (mensagem não essencial, LGPD).
- Nova operação/evento de captura no conector: desnecessário — `pedidoConversa` já traz assunto e referência.
