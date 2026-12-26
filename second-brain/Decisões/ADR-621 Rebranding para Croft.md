---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, marca, rebranding]
---
# ADR-621: Rebranding de LigaSystem para Croft

## Contexto
O produto passou a se chamar **Croft**. Era preciso trocar a marca em tudo o que é visível, sem quebrar a produção nem o contrato de integração com o LigaZap.

## Decisão
- **Trocado para Croft** (149 ocorrências: "LigaSystem" e "Liga System"): interface (`public/`), app React (`web/`), manifest e ícones (`croft-192.png`/`croft-512.png`), título das páginas, nome na tela inicial, documentação (`README`, `docs/`, `CLAUDE.md`, `.env.example`), mensagens e comentários do servidor. Cache do service worker: `croft-interface-v41`. Novidade "Agora somos Croft".
- **Mantido de propósito** (renomear quebraria produção ou integração):
  - Papéis de banco `ligasystem_app` e `ligasystem_worker` (usados em todos os grants/RLS e no banco de produção).
  - Host e URL do deploy (`ligasystem-api.onrender.com`) e o projeto Supabase.
  - Prefixo das chaves de API (`ls_`), do token de sessão (`lss_`) e dos cookies — embutidos nos segredos já emitidos.
  - **Contrato de webhook**: o header de assinatura `x-ligasystem-signature` (e `X-LigaSystem-Event*`) e o user-agent `LigaSystem-Webhooks/1.0`, que os assinantes já validam; o pg_cron de produção os emite.
  - Migrations, seeds e SQL do Supabase já aplicados (histórico; só comentários citam o nome antigo).
  - O caderno interno (`second-brain/`), que não é informação de produto.
- A marca (logo) é um traço de ECG, não um wordmark: os arquivos foram só renomeados.

## Consequências
- Tudo o que o usuário vê passou a ser Croft; nenhum dado, acesso ou integração muda.
- Os identificadores técnicos que carregam o nome antigo seguem por compatibilidade; uma eventual troca deles exige um plano coordenado com a produção e os assinantes.
