---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, suporte]
---
# ADR-370: Relato de problema na interface

Parte da leva 4 de melhorias de interface (ADR-370 a ADR-379). Nada pago nem externo (ADR-006).

## Contexto
Quando algo dava errado, a equipe mandava mensagem solta ("o sistema travou"), sem a tela, o navegador ou o erro. Assim era difícil achar a causa.

## Decisão
- **Envio:** "Relatar um problema" (menu Minha conta ou busca geral) abre um texto livre. O pedido vai para `POST /interface-reports` (equipe) com a tela, o navegador, a versão publicada e até 10 erros técnicos recentes da página.
- **Sem paciente:** a tela pede para não escrever dado de paciente.
- **Admin:** vê os relatos em "Relatos recebidos" (`GET /interface-reports`) e encerra cada um com uma nota (`POST /interface-reports/:id/resolve`).
- **Tabela** `interface_reports` (migration 230):
  - RLS `tenant_isolation`, `SELECT, INSERT, UPDATE` para `ligasystem_app`, sem acesso de anon e authenticated.
  - O banco limita o texto e os erros anexados e exige nota e autor para resolver.

## Consequências
- **Auditoria:** `relatar_problema` e `resolver_relato`.
- **O agente de IA** não envia relato (403).
