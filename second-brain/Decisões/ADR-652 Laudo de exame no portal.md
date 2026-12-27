# ADR-652 — Laudo de exame no portal do paciente

## Contexto
O portal já mostra a situação do laudo (aguardando / em elaboração / pronto / entregue), mas o aviso de "laudo pronto"
manda retirar na recepção. O texto do laudo não fica no Croft — fica no RIS/PACS (ver `014_laudos.sql`), que só guarda o
fluxo e o prazo. Para o paciente baixar o laudo pelo portal faltava guardar o **arquivo** (PDF) do laudo e controlar a
liberação. Conferido no código: não existia. Regra clínica: achado crítico não vai ao portal — o médico comunica antes
(o portal já não antecipa laudo crítico).

## Decisão
- Migração `264_laudo_portal.sql`: tabela `exam_report_files` — arquivo PDF (bytea, ≤2 MB, assinatura `%PDF-`), ligado ao
  agendamento do exame e ao paciente, com `sha256`, sinalizador `portal` (liga/desliga a disponibilidade) e retirada
  (uma vez). Gatilho de imutabilidade (o conteúdo e os metadados não mudam; só `portal` enquanto não retirado, e a
  retirada). RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a `ligasystem_app` (sem DELETE), REVOKE de
  anon/authenticated.
- Serviço `src/services/laudoPortal.ts`: `anexar` (só exame **liberado** e **sem achado crítico**), `listar`,
  `arquivoStaff`, `definirPortal` (reacender exige exame liberado e não crítico), `remover`; e, para o portal,
  `doPortal` e `arquivoPortal` (sempre do próprio paciente, liberado e não crítico). Tudo auditado em
  `exam_report_file`.
- Rotas: `GET /reports/:id/files`, `POST /reports/:id/files` (`:id` = agendamento), `GET /report-files/:id/download`,
  `POST /report-files/:id/portal`, `POST /report-files/:id/remove` (anexar/portal/retirar só recepção).
- Portal: a lista "Atendimentos e laudos" ganha o link **Baixar laudo (PDF)** quando há arquivo no portal; rota
  `GET /portal/laudo/:agendamento` entrega o PDF (sem cache, só do titular). A flag vem por uma subconsulta na própria
  query do painel, sem consulta a mais (teto de 30).
- Interface: nova tela **Laudo no portal** em Gestão de Laudos (prefixo `lp`) — lista os exames liberados sem achado
  crítico, anexa o PDF, liga/desliga o portal, abre e retira o arquivo.

## Consequências
- O paciente baixa o laudo pelo portal quando o hospital libera; o achado crítico continua fora do portal.
- `npm run -s check`: typecheck, app.js e e2e. A seção do e2e cobre anexar (permissões, não-PDF, exame não liberado,
  consulta), download pela equipe e pelo paciente, o painel com o link, ligar/desligar o portal, recusa do achado
  crítico, imutabilidade do arquivo (gatilho), retirada, auditoria, RLS e grants (sem DELETE, sem anon/authenticated).
  Migração 264.
