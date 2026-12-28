# Croft: guia rápido para o Claude Code

Sistema hospitalar (agenda, prontuário, faturamento, portal do paciente) integrado ao LigaZap (WhatsApp). Respostas ao usuário em português, curtas. Projeto 100% gratuito (ADR-006): nada pago.

## Economia de tokens (siga sempre)
- Não leia arquivo grande inteiro: `public/app.js` (~8,5 mil linhas), `scripts/e2e.ts` (~7 mil), `src/routes/api.ts`, `public/index.html`. Use `grep -n` e `sed -n 'a,bp'` no trecho certo.
- Para os testes, use `npm run -s check` (typecheck, app.js, e2e e, com `LIGAZAP_CONECTOR`, o contrato): mostra só os totais e as falhas. Com `CHECK_UI=1`, também o teste de tela (`npm run ui`, Playwright e axe, ~4 min); `CHECK_UI=todas` inclui as varreduras das ~330 telas: acessibilidade, celular, tempo de abertura e diálogos (~25 min). `UI_SO=5` roda só uma seção. Tudo roda no CI.
- Produção: `npm run -s smoke -- <url> /health /api/v1/rota -- trechoNoAppJs trechoNoIndex`.
- Inserções grandes: um script Python com `assert s.count(ancora) == 1` e substituição, em vez de vários Edits.
- Relatório final: o que mudou, os testes (números) e as pendências, em poucas linhas. Sem repetir o código.
- Não use subagentes sem pedido do usuário.

## Regras
- Branch de trabalho indicada pela sessão; nunca push na main. O usuário mescla os PRs (o remoto antigo ligasystem/agendamento redireciona para ligazap/agendamento).
- Migration em produção (Supabase do Croft, nunca o projeto "Protocolo"): pergunte antes, aplique e confira RLS, política, grants e o acesso de anon/authenticated.
- Não grave dados de produção pelo usuário; não exponha segredos.
- Antes de propor um módulo, confirme no código que ele não existe.

## Padrões do código
- Stack: Node 22, TypeScript, Express 4, pg (date volta como 'YYYY-MM-DD'), Zod. Erros: `AppError(status, CODIGO, mensagem)`; Zod vira 400.
- Banco: migrations numeradas em `db/migrations/NNN_nome.sql`. Tabela nova: RLS com a política `tenant_isolation` (`current_tenant()`), `GRANT SELECT, INSERT, UPDATE` a `ligasystem_app` (sem DELETE), REVOKE de anon/authenticated. O papel `ligasystem_worker` (pg_cron em produção) só recebe grant explícito.
- Documento médico (atestado, receita, encaminhamento, pedido de exames): texto congelado (hash e gatilho), código de verificação, conferência pública em `/verificar` por uma função `*_lookup` SECURITY DEFINER, sem dado clínico.
- Serviço em `src/services/<modulo>.ts`; rotas em `src/routes/api.ts` com `allow(...)` (STAFF = recepcao, farmacia, faturamento, admin), `tx(req, db => ...)`, `uuidParam(req)`; auditoria com `audit(db, ctx, {...})`.
- Portal (`src/routes/portal.ts`): HTML sem script (CSP), sessão por `comSessao`, CSRF em POST; dados em `portal.painel` (`src/services/portal.ts`).
- Interface (`public/app.js` + `index.html`): aba com `data-tab` (e o mesmo `data-tab` numa tela de `MODULOS` em `public/navegacao.js`, a fonte única do menu, roda, busca, caminho e licenças; `node scripts/check-navegacao.mjs` confere), mapa de abas perto da linha 195, helpers `ask/run/api/table/badge/toast`; prefixo de id único por módulo (ex.: `px`, `ec`, `pv`). O cabeçalho da tela é automático (`public/telas.js`): a explicação vai num `p.muted.small` no topo da `section`; cores só por variáveis de `public/visual.css`, o único lugar que as define (há tema escuro; ADR-678); o que fica fixo ao rolar começa em `--topo-h`; lista vazia, carregando e erro usam `estado-vazio`, `estado-carregando` e `estado-erro`. Arquivo novo da interface entra no `SHELL` de `public/sw.js`; entrega para a equipe ganha item em `NOVIDADES` (`public/recursos.js`).

## Roteiro de cada módulo
1. ADR em `second-brain/Decisões/ADR-NNN Nome.md` (o próximo número é o maior + 1), entrada no README (lista de funcionalidades) e linha no checklist de `second-brain/Projetos/Croft.md`.
2. Seção do e2e `98z?` como IIFE depois da última, com auditoria e RLS no fim.
3. `npm run -s check`; Playwright (Chromium já instalado) só no fluxo novo; pare o servidor que iniciar.
4. Commit `feat: <módulo> (ADR-NNN)` e push; texto do PR no scratchpad da sessão.
