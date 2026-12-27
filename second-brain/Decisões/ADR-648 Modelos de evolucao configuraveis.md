# ADR-648 — Modelos de evolução (SOAP) configuráveis pelo hospital

## Contexto
O PEP já começa a evolução por um modelo (ADR-632), mas os modelos eram **fixos no código** (`PP_MODELOS`, client-side):
oncologia (consulta 1ª vez, retorno em QT, intercorrência, orientação). Tasy e Amigo deixam cada serviço cadastrar os
seus **textos padrão / "smart phrases"**. Faltava isso.

## Decisão
- Nova tabela `note_templates` (migration 261): nome, tipo (consulta/evolucao/intercorrencia/orientacao), especialidade
  opcional e os quatro campos SOAP (ao menos um preenchido, por CHECK). RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE
  a `ligasystem_app` (sem DELETE; inativa com `active = false`), REVOKE de anon/authenticated.
- Serviço `prontuario`: `listarModelos`, `criarModelo` (código `MEV-AAAA-NNNNNN`, auditado), `inativarModelo` (auditado).
  Rotas `GET/POST /records/note-templates` e `POST /records/note-templates/:id/inactivate` (`allow(...STAFF)`).
- PEP: o botão **Modelos** cadastra/inativa; o seletor da Evolução passa a oferecer os modelos fixos **e** os do hospital
  (marcados "· hospital"). A evolução em si segue assinada e imutável (`clinical_notes`); o modelo é só o ponto de partida.

## Consequências
- Cada hospital monta a sua biblioteca de evoluções; nada muda no fluxo de assinatura.
- Migration com tabela nova: precisa ser aplicada em produção (Supabase do Croft) — perguntar antes, conferir RLS,
  política, grants e o acesso de anon/authenticated.
- `npm run -s check`: typecheck ok; e2e inclui cadastro, validação, listagem, inativação, auditoria e RLS. SW → `v50`.
