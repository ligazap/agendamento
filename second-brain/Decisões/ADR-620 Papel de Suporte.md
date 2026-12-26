---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, seguranca, papeis, rbac]
---
# ADR-620: Papel de Suporte (acesso amplo, sempre auditável)

## Contexto
Quem dá suporte ao hospital precisa de acesso amplo para resolver qualquer coisa, sem criar um acesso oculto. Foi recusada a ideia de um papel "invisível" que burlasse a auditoria (ADR-619): num sistema de saúde isso é inaceitável sob a LGPD.

## Decisão
- Novo papel de login **`suporte`** no enum `api_role` (migration 256), ao lado de recepcao, farmacia, faturamento e admin.
- **Acesso amplo:** o suporte espelha o admin. `allow()` passa o suporte como passa o admin, por meio do helper `ehAdmin(role)`; as duas checagens diretas de admin fora do `allow()` (fechar turno de outro operador na tesouraria; liberação médica na triagem respiratória) também aceitam o suporte.
- **Sempre auditável:**
  - `ctx.role` vem da sessão/chave, nunca do cliente, então toda ação do suporte entra em `audit_logs` com o autor no formato `nome (suporte)`.
  - `audit_logs` é append-only (só INSERT/SELECT; sem UPDATE/DELETE) — ninguém, nem admin nem suporte, apaga rastro.
  - Na tela de Auditoria, o filtro **"Só ações do suporte"** (`GET /audit?papel=suporte`) lista tudo o que o suporte fez.
- **Isolamento preservado (LGPD):** o suporte é um usuário comum preso ao seu tenant pela RLS; não há acesso multi-tenant. Nenhum grant novo a anon/authenticated.
- **Interface:** o papel real aparece no crachá e na gestão de usuários (rótulo "Suporte (acesso amplo, auditado)"); para os controles da tela, o front trata o suporte como admin (o papel real segue no crachá e na auditoria).
- **Mantido de propósito:** a proteção do último admin na gestão de usuários e o mascaramento do autor de eventos de segurança (não punitivo) continuam restritos ao admin.

## Consequências
- Há um papel de suporte forte e rastreável, sem porta dos fundos.
- Quem audita vê, num filtro, todas as ações do suporte; nada pode ser ocultado ou apagado.
