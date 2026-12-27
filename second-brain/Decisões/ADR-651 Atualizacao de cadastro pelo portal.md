# ADR-651 — Atualização de cadastro e contatos pelo portal

## Contexto
O portal do paciente já deixa confirmar, remarcar, cancelar, avisar atraso, pedir ligação e fazer o pré-check-in, e o
pré-cadastro (ADR-539) coleta os dados de um paciente **novo**. Faltava o paciente **já cadastrado** manter os próprios
dados de contato em dia (mudou de telefone, e-mail ou endereço) — hoje só a recepção edita o cadastro. Deixar o paciente
gravar direto no cadastro é risco de qualidade e de LGPD (dado de contato é usado em cobrança e avisos clínicos), então
não pode ser gravação automática. Conferido no código: não existia fluxo de autoatualização de contato pelo paciente.

## Decisão
- Migração `263_atualizacao_cadastro.sql`: tabela `patient_update_requests` — `fields` (jsonb, objeto não vazio) com a
  proposta, `status` (pendente/aplicado/recusado), `source` 'portal', revisor e nota. Uma solicitação **pendente** por
  paciente (índice único parcial); a nova substitui a anterior. RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a
  `ligasystem_app` (sem DELETE), REVOKE de anon/authenticated. CHECK amarra status × revisor/data.
- Serviço `src/services/atualizacaoCadastro.ts`: só os campos de contato (WhatsApp, e-mail, 2º telefone, endereço,
  contato de emergência), validados pelo **mesmo** schema do cadastro (`patientCreateShape`). `solicitar` (portal) grava
  a proposta; `aplicar` (recepção) grava no cadastro reusando `updatePatient` (que valida e audita a mudança do
  paciente) e marca aplicado; `recusar` guarda o motivo. Tudo auditado em `patient_update_request`.
- Portal: painel ganha "Meus dados de contato" com link para `/portal/meus-dados` (página própria, fora do painel, para
  não pesar o limite de consultas). O paciente vê os dados atuais, propõe o que mudou e envia (CSRF). Nada entra no
  cadastro na hora.
- Rotas de equipe `GET /patient-update-requests`, `POST /:id/apply` e `/:id/reject` (`allow(...STAFF)`; aplicar/recusar
  só recepção/admin). Interface: nova tela **Atualizações do portal** em Paciente (prefixo `acp`), com a fila por
  situação, a proposta campo a campo e os botões aplicar/recusar.

## Consequências
- O paciente mantém o contato em dia sem ligar para a recepção, mas a recepção continua dona do cadastro: confere antes
  de gravar e tem a trilha de auditoria.
- `npm run -s check`: typecheck, app.js e e2e. A seção do e2e cobre o envio pelo portal, a substituição da pendente, a
  validação, aplicar (grava no cadastro), recusar, auditoria, RLS e grants (sem DELETE, sem anon/authenticated).
  Migração 263.
