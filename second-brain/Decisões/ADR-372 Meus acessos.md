---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, acessos]
---
# ADR-372: Meus acessos

Parte da leva 4 de melhorias de interface (ADR-370 a ADR-379). Nada pago nem externo (ADR-006).

## Contexto
Quem esquecia a sessão aberta em outro computador só podia encerrá-la trocando a senha.

## Decisão
- **Lista:** `GET /me/sessions` mostra as sessões abertas do usuário, com o navegador e o sistema em linguagem simples, o IP pela metade, o início, o último uso e a atual marcada.
- **Encerrar:** `POST /me/sessions/:id/revoke` encerra outra sessão, que deixa de valer na hora (401). A atual se encerra pelo Sair (409).
- **Chaves de API:** não têm sessão; a tela explica.

## Consequências
- **Auditoria:** `encerrar_acesso`.
- **Sem tabela nova:** usa `user_sessions`.
