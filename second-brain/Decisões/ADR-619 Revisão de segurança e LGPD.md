---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, seguranca, lgpd]
---
# ADR-619: Revisão de segurança e LGPD

## Contexto
Auditoria do código em busca de brechas de invasão e de risco a dados de paciente (LGPD), a pedido.

## Decisão
- **Achados: o sistema já está sólido.** Nada crítico a corrigir:
  - SQL sempre parametrizado (sem injeção); os poucos `${...}` em query são fragmentos constantes, enum fixo ou união de literais.
  - RLS com `tenant_isolation` em toda tabela com `tenant_id`; `sso_logins` usa `USING (false)` e nenhum grant (só funções SECURITY DEFINER).
  - Sem grant a `anon`/`authenticated`; toda função SECURITY DEFINER com `search_path` fixo.
  - Cabeçalhos fortes: CSP (`script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`), nosniff, X-Frame-Options, HSTS em produção, COOP, no-store.
  - Portal: HTML escapado por `esc()`, CSRF em POST, sessão em cookie HttpOnly, trava após 5 erros de data de nascimento.
  - Login da equipe: limite por IP e verificação de senha em tempo constante; `.env` fora do git; sem CORS (só mesma origem); webhooks só de saída.
- **Ajuste aplicado:** a trigger `signature_requests_imutavel` ganhou `search_path = ''` (único aviso do advisor do Supabase). A função só compara colunas e levanta exceção; o comportamento não muda (migration 255).
- **Recomendação registrada (fora deste passe):** `zod` tem advisory de DoS (GHSA-mrhx-c7xc-m3w5) corrigido só no 4.6.7 (major, breaking). O código usa a API v3 e o corpo das requisições é limitado a 256 kb, o que contém o ataque; a migração para o zod 4 deve ser uma mudança isolada e testada.

## Consequências
- O advisor de segurança do Supabase fica sem apontamentos.
- A migração do zod fica como item de acompanhamento, com o risco mitigado pelo limite de corpo.
