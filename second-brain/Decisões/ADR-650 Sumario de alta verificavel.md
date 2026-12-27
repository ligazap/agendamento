# ADR-650 — Sumário de alta verificável

## Contexto
O PEP já emite documentos médicos verificáveis a partir de um atendimento — atestado/declaração (ADR-096), receita
(ADR-097), encaminhamento (ADR-101), pedido de exames (ADR-102) e relatório médico (ADR-103) — todos com o mesmo
padrão: texto congelado por hash e gatilho, código de verificação e conferência pública em `/verificar` por uma
função `*_lookup` SECURITY DEFINER, sem dado clínico. Faltava o **sumário de alta**, documento de encerramento do
atendimento/internação (motivo, diagnósticos, evolução, procedimentos, medicações na alta, orientações e retorno),
recurso padrão no Tasy/Amigo. Não existia tabela nem rota para ele (conferido no código).

## Decisão
- Migração `262_sumario_alta.sql`: tabela `discharge_summaries` no padrão de documento médico — código
  `SUM-AAAA-NNNNNN`, médico do atendimento (nome e conselho congelados), período (internação opcional + data de alta),
  seções (motivo, diagnósticos, procedimentos, evolução, medicações na alta, orientações, retorno), CID só com
  autorização, `content` + `content_sha256`, `verification_code`. Gatilho de imutabilidade (só o cancelamento muda),
  função `discharge_summary_lookup` SECURITY DEFINER, RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a
  `ligasystem_app` (sem DELETE), REVOKE de anon/authenticated. Um sumário válido por atendimento.
- Serviço `src/services/sumarioAlta.ts` (emitir/listar/ver/cancelar/imprimir/doPaciente/localizar/conferencia), reusando
  helpers de `atestados.ts` (código, hash, abreviar, prazos). Rotas `GET/POST /discharge-summaries`,
  `GET /discharge-summaries/:id[/print]`, `POST /discharge-summaries/:id/cancel` (`allow(...STAFF)`; emissão e
  cancelamento por recepção, como os outros documentos). Emite-se até 30 dias depois do atendimento.
- Conferência pública: `/verificar/<código>` mostra o período e o médico, sem os diagnósticos, as medicações nem o
  texto (sigilo) — só o hash para conferir o papel.
- Portal do paciente: nova seção "Sumários de alta (12 meses)", com ver e imprimir (`/portal/sumario/:id`).
- Interface: nova tela **Sumários de alta** em Consultório Médico (prefixo `sa`), atalho no prontuário (PP_DOCS).

## Consequências
- O hospital emite e o paciente/terceiro confere o sumário de alta como os demais documentos médicos.
- `npm run -s check`: typecheck, app.js e e2e. A seção do e2e cobre emissão, validação, imutabilidade/cancelamento,
  conferência pública sem dado clínico, auditoria, RLS e grants (sem DELETE, sem anon/authenticated). Migração 262.
